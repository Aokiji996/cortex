// Where the parts of a drawn diagram stand in its source (diagram-map.ts): a flowchart's nodes, edges and subgraphs
// by their ids, the right one of two parts that say the same, an edge without words by its statement, any other kind
// by its words; which part a mark of the source shows on; what changed between two texts of a diagram.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'pele';
import { byWords, flowChanges, flowPlaces, lineChanges, partsAt, placeParts, scanFlow, type Drawn, type FlowModel, type Place } from '../../src/diagram-map.ts';

/** What pele reads of a flowchart, as the page hands it over (pele.ts). */
function model(src: string): FlowModel {
  const m = parse(src);
  assert.equal(m.type, 'flowchart');
  if (m.type !== 'flowchart') throw new Error('not a flowchart');
  return { nodes: [...m.nodes.keys()], edges: m.edges.map((e) => ({ id: e.id ?? '', start: e.start, end: e.end })), groups: m.subgraphs.map((g) => ({ id: g.id, title: g.title })) };
}
const places = (src: string) => placeParts(src, [], model(src));
const at = (src: string, p: Place | undefined) => (p ? src.slice(p.at.s, p.at.e) : null);
const lineOfPlace = (src: string, p: Place) => src.slice(0, p.at.s).split('\n').length;

const FLOW = `flowchart TD
  A[Encoder] --> B[Encoder]
  B -->|tokens| C{Good?}
  C -- yes --> D((Done))
  C -. no .-> A
  subgraph S1 [Training loop]
    X[Loss] ==> Y[Step]
  end
  D --> X & Y
  A --> B`;

test('a flowchart\'s node stands on its own words, also when another node says the same', () => {
  const p = places(FLOW);
  assert.equal(at(FLOW, p.get('node:A')), 'Encoder');
  assert.equal(at(FLOW, p.get('node:B')), 'Encoder');
  assert.ok(p.get('node:A')!.at.s < p.get('node:B')!.at.s, 'two places');
  assert.equal(FLOW.slice(p.get('node:B')!.at.s - 2, p.get('node:B')!.at.e + 1), 'B[Encoder]');
  assert.equal(at(FLOW, p.get('node:C')), 'Good?');
  assert.equal(at(FLOW, p.get('node:D')), 'Done');
  // every place a node is named is the node's: a mark on its id further down shows on it
  assert.deepEqual(p.get('node:A')!.spans.map((x) => FLOW.slice(x.s, x.e)), ['A[Encoder]', 'A', 'A']);
});

test('a node whose words are written after its first mention, and one with no words', () => {
  const src = 'flowchart LR\n  A --> B\n  B[Second]\n  A[First]\n  A --> C';
  const p = places(src);
  assert.equal(at(src, p.get('node:A')), 'First');
  assert.equal(at(src, p.get('node:B')), 'Second');
  assert.equal(at(src, p.get('node:C')), 'C');
  assert.equal(lineOfPlace(src, p.get('node:C')!), 5);
});

test('an edge stands on its words; one without words on its statement, the arrow with both ends', () => {
  const p = places(FLOW), m = model(FLOW);
  const edge = (start: string, end: string, k = 0) => p.get(`edge:${m.edges.filter((e) => e.start === start && e.end === end)[k]!.id}`);
  assert.equal(at(FLOW, edge('B', 'C')), 'tokens');
  assert.equal(at(FLOW, edge('C', 'D')), 'yes');
  assert.equal(at(FLOW, edge('C', 'A')), 'no');
  assert.equal(at(FLOW, edge('A', 'B')), 'A[Encoder] --> B[Encoder]');
  assert.equal(at(FLOW, edge('A', 'B', 1)), 'A --> B', 'the second edge between the same two nodes is the second written');
  assert.equal(at(FLOW, edge('X', 'Y')), 'X[Loss] ==> Y[Step]');
  assert.equal(at(FLOW, edge('D', 'X')), 'D --> X & Y');
  assert.equal(at(FLOW, edge('D', 'Y')), 'D --> X & Y');
});

test('a subgraph stands on its title, with an id, without one, and with its id alone', () => {
  const src = 'flowchart TD\n  subgraph S1 [Training loop]\n    a\n  end\n  subgraph "Quoted title"\n    b\n  end\n  subgraph one\n    c\n  end\n  subgraph Two words\n    d\n  end';
  const p = places(src), m = model(src);
  assert.deepEqual(m.groups.map((g) => at(src, p.get(`cluster:${g.id}`))).sort(), ['Quoted title', 'Training loop', 'Two words', 'one']);
});

test('the shapes and arrows mermaid writes are read as pele reads them', () => {
  const src = `flowchart LR
  a1["Quoted (text) ]"] --o b-2(Round)
  b-2 x--x c.3([Stadium])
  c.3 <--> d[[Sub]]
  d --- e[(DB)]
  e ---->|long| f>Flag]
  f -.- g{{Hex}}
  g == thick ==> h[/Para/]
  h ~~~ i[\\Inv\\]
  i --> j(((Double)))
  l:::cls --> m@{ shape: rect, label: "Long form" }
  n e1@--> o
  p & q --> r & s
  %% a comment
  style a1 fill:#f9f
  t["\`md **bold**\`"] -- "quoted label" --> u
  graph2 --> endless`;
  const p = places(src), m = model(src);
  for (const id of m.nodes) assert.ok(p.has(`node:${id}`), `node ${id}`);
  for (const e of m.edges) assert.ok(p.has(`edge:${e.id}`), `edge ${e.start} to ${e.end}`);
  const words = (id: string) => at(src, p.get(`node:${id}`));
  assert.deepEqual(['a1', 'b-2', 'c.3', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'm', 't'].map(words), ['Quoted (text) ]', 'Round', 'Stadium', 'Sub', 'DB', 'Flag', 'Hex', 'Para', 'Inv', 'Double', 'Long form', 'md **bold**']);
  const edge = (start: string, end: string) => at(src, p.get(`edge:${m.edges.find((e) => e.start === start && e.end === end)!.id}`));
  assert.equal(edge('e', 'f'), 'long');
  assert.equal(edge('g', 'h'), 'thick');
  assert.equal(edge('t', 'u'), 'quoted label');
  assert.equal(edge('n', 'o'), 'n e1@--> o');
  assert.equal(edge('q', 'r'), 'p & q --> r & s');
  assert.equal(edge('b-2', 'c.3'), 'b-2 x--x c.3([Stadium])');
});

test('a one-line graph with semicolons is read', () => {
  const src = 'graph LR; A-->B; B-- text -->C; C-.->D;';
  const scan = scanFlow(src);
  assert.deepEqual(scan.edges.map((e) => [e.start, e.end, e.label ? src.slice(e.label.s, e.label.e) : '']), [['A', 'B', ''], ['B', 'C', 'text'], ['C', 'D', '']]);
});

test('a part this reading does not find is looked for by its words, and one that stands nowhere is left out', () => {
  const src = 'flowchart TD\n  A[One] --> B[Two]';
  // pele names an edge this reading does not write between these two nodes: it is not guessed
  const m: FlowModel = { nodes: ['A', 'B', 'Z'], edges: [{ id: 'L_A_B_0', start: 'A', end: 'B' }, { id: 'L_A_B_2', start: 'A', end: 'B' }], groups: [] };
  const drawn: Drawn[] = [{ key: 'node:Z', kind: 'node', id: 'Z', words: 'flowchart' }, { key: 'text:#0', kind: 'text', id: '#0', words: 'Nowhere' }];
  const p = placeParts(src, drawn, m);
  assert.equal(at(src, p.get('node:A')), 'One');
  assert.equal(p.has('edge:L_A_B_0'), false);
  assert.equal(p.has('edge:L_A_B_2'), false);
  assert.equal(at(src, p.get('node:Z')), 'flowchart');
  assert.equal(p.has('text:#0'), false);
});

const SEQ = `sequenceDiagram
  participant W as Worker
  participant H as Hub
  W->>H: Ask for a task
  H-->>W: A task
  Note over W,H: The worker runs it
  W->>H: Ask for a task`;

test('another kind is matched by its words: the longer first, the first drawn at the first written', () => {
  const drawn: Drawn[] = [
    { key: 'text:W', kind: 'text', id: 'W', words: 'Worker' }, { key: 'text:H', kind: 'text', id: 'H', words: 'Hub' },
    { key: 'text:i0', kind: 'text', id: 'i0', words: 'Ask for a task' }, { key: 'text:i1', kind: 'text', id: 'i1', words: 'A task' },
    { key: 'text:i2', kind: 'text', id: 'i2', words: 'The worker runs it' }, { key: 'text:i4', kind: 'text', id: 'i4', words: 'Ask for a task' },
    { key: 'text:#0', kind: 'text', id: '#0', words: '[Every minute]' }, { key: 'text:#1', kind: 'text', id: '#1', words: '45%' },
  ];
  const src = `${SEQ}\n  loop Every minute\n  end`;
  const p = byWords(src, drawn);
  const line = (key: string) => lineOfPlace(src, p.get(key)!);
  assert.deepEqual(['text:W', 'text:H', 'text:i0', 'text:i1', 'text:i2', 'text:i4'].map(line), [2, 3, 4, 5, 6, 7]);
  assert.equal(at(src, p.get('text:i1')), 'A task');
  assert.equal(at(src, p.get('text:#0')), 'Every minute', 'the signs the drawing puts around words are not the source\'s');
  assert.equal(p.has('text:#1'), false, 'words the drawing works out stand nowhere');
  // words drawn over two lines stand where they are written on one, and whole words only
  const wrapped = byWords('pie\n  "A long label" : 3\n  "Along" : 1', [{ key: 'text:a', kind: 'text', id: 'a', words: 'A longlabel' }, { key: 'text:b', kind: 'text', id: 'b', words: 'long' }]);
  assert.equal(wrapped.get('text:a') && 'pie\n  "A long label" : 3\n  "Along" : 1'.slice(wrapped.get('text:a')!.at.s, wrapped.get('text:a')!.at.e), 'A long label');
  assert.equal(wrapped.has('text:b'), false, 'no place is left for words inside words taken, nor inside a longer word');
});

test('a mark of the source shows on the part whose place holds it most closely', () => {
  const p = places(FLOW), m = model(FLOW);
  const mark = (words: string, nth = 1) => { let i = -1; for (let k = 0; k < nth; k++) i = FLOW.indexOf(words, i + 1); return partsAt(p, { s: i, e: i + words.length }); };
  const edge = (start: string, end: string, k = 0) => `edge:${m.edges.filter((e) => e.start === start && e.end === end)[k]!.id}`;
  assert.deepEqual(mark('Encoder'), ['node:A']);
  assert.deepEqual(mark('Encoder', 2), ['node:B']);
  assert.deepEqual(mark('B[Encoder]'), ['node:B'], 'a node with its id and its shape');
  assert.deepEqual(mark('coder', 2), ['node:B'], 'a part of its words');
  assert.deepEqual(mark('tokens'), [edge('B', 'C')]);
  assert.deepEqual(mark('B -->|tokens| C{Good?}'), [edge('B', 'C')], 'an edge\'s whole statement');
  assert.deepEqual(mark('-->'), [edge('A', 'B')], 'an arrow alone');
  assert.deepEqual(mark('A --> B'), [edge('A', 'B', 1)]);
  assert.deepEqual(mark('D --> X & Y').sort(), [edge('D', 'X'), edge('D', 'Y')].sort(), 'one statement, two edges');
  assert.deepEqual(mark('Training loop'), ['cluster:S1']);
  assert.deepEqual(mark('flowchart TD'), [], 'in no part\'s place: the whole diagram\'s');
  assert.deepEqual(partsAt(p, { s: 0, e: FLOW.length }), []);
});

test('what changed in a flowchart is told part by part, and what it holds no more is named', () => {
  const now = FLOW.replace('|tokens|', '|features|').replace('X[Loss]', 'X[Total loss]').replace('  C -. no .-> A\n', '').replace('  A --> B', '  A --> B\n  Y --> Z[New]').replace('D((Done))', 'D[Done]');
  const p = places(now), m = model(now), ch = flowChanges(FLOW, p, now);
  const edge = (start: string, end: string, k = 0) => `edge:${m.edges.filter((e) => e.start === start && e.end === end)[k]!.id}`;
  assert.deepEqual(ch.changed.sort(), [edge('B', 'C'), 'node:D', 'node:X'].sort());
  assert.deepEqual(ch.added.sort(), [edge('Y', 'Z'), 'node:Z'].sort());
  assert.deepEqual(ch.gone, ['C → A “no”']);
  const gone = flowChanges(FLOW, places('flowchart TD\n  A[Encoder] --> B[Encoder]'), 'flowchart TD\n  A[Encoder] --> B[Encoder]').gone;
  assert.ok(gone.includes('C “Good?”') && gone.includes('subgraph “Training loop”') && gone.includes('B → C “tokens”'), gone.join(', '));
  assert.deepEqual(flowChanges(FLOW, places(FLOW), FLOW), { changed: [], added: [], gone: [] });
  // a part stays the same part when only where it is written moves
  const moved = FLOW.replace('flowchart TD', 'flowchart LR\n  %% a note');
  assert.deepEqual(flowChanges(FLOW, places(moved), moved), { changed: [], added: [], gone: [] });
});

test('another kind is compared line by line', () => {
  const now = SEQ.replace('  H-->>W: A task\n', '  H-->>W: Two tasks\n').replace(/$/, '\n  H-->>W: None left');
  const drawn: Drawn[] = [{ key: 'text:i0', kind: 'text', id: 'i0', words: 'Ask for a task' }, { key: 'text:i1', kind: 'text', id: 'i1', words: 'Two tasks' }, { key: 'text:i5', kind: 'text', id: 'i5', words: 'None left' }, { key: 'text:W', kind: 'text', id: 'W', words: 'Worker' }];
  const ch = lineChanges(SEQ, byWords(now, drawn), now);
  assert.deepEqual(ch.changed.sort(), ['text:i1', 'text:i5']);
  assert.deepEqual(ch.gone, ['H-->>W: A task']);
  assert.deepEqual(flowPlaces('flowchart TD\n  A').get('node:A')!.said, 'A');
});
