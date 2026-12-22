// What the language gives a file on disk, given to the review's `now` page that shows it.
//
// The right side of a diff is a page of the review (a read-only file system), never the file
// itself, so nothing can be typed into the agent's code from the review. The language servers
// know the file on disk only. So each feature master reads code with is asked of the file, at the
// same place (the page holds the same text), and its answer given to the page: go to definition,
// declaration, type definition and implementation, the references, hover, the highlights of a
// name, the outline (and with it the breadcrumbs), folding, and the problems. A place in another
// file of the review is given as its page, so that master stays in pages that take no typing; a
// place outside the review is given as it is.

import * as vscode from 'vscode';
import { SCHEME } from './uris.ts';

export interface Pages {
  /** The file on disk a page shows, when it shows one (the `now` page of a file in review). */
  fileOf(page: vscode.Uri): vscode.Uri | undefined;
  /** The page that shows a file on disk, when the review has one for it. */
  pageOf(file: vscode.Uri): vscode.Uri | undefined;
}

type Place = vscode.Location | vscode.LocationLink;

export function proxyLanguage(pages: Pages): vscode.Disposable {
  const selector: vscode.DocumentSelector = { scheme: SCHEME };
  const toPage = (uri: vscode.Uri) => pages.pageOf(uri) ?? uri;
  const place = (p: Place): Place => ('targetUri' in p ? { ...p, targetUri: toPage(p.targetUri) } : new vscode.Location(toPage(p.uri), p.range));
  /** Asks a feature of the file a page shows; nothing for a page that shows none. */
  const ask = async <T>(page: vscode.TextDocument, command: string, ...args: unknown[]): Promise<T | undefined> => {
    const file = pages.fileOf(page.uri);
    if (!file) return undefined;
    return vscode.commands.executeCommand<T>(command, file, ...args);
  };
  const places = (command: string): vscode.DefinitionProvider & vscode.DeclarationProvider & vscode.TypeDefinitionProvider & vscode.ImplementationProvider => {
    const provide = async (doc: vscode.TextDocument, at: vscode.Position) => (await ask<Place[]>(doc, command, at))?.map(place) as vscode.Location[] | undefined;
    return { provideDefinition: provide, provideDeclaration: provide, provideTypeDefinition: provide, provideImplementation: provide };
  };

  // The problems the language finds in the file, shown on its page.
  const problems = vscode.languages.createDiagnosticCollection('hubReview');
  const showProblems = (page: vscode.Uri) => {
    const file = pages.fileOf(page);
    problems.set(page, file ? vscode.languages.getDiagnostics(file) : []);
  };
  const openPages = () => vscode.workspace.textDocuments.filter((d) => d.uri.scheme === SCHEME).map((d) => d.uri);
  const opened = (doc: vscode.TextDocument) => {
    if (doc.uri.scheme !== SCHEME) return;
    const file = pages.fileOf(doc.uri);
    // (A language server looks at a file once it is open: it is opened, not shown.)
    if (file) void vscode.workspace.openTextDocument(file).then(() => showProblems(doc.uri), () => {});
    showProblems(doc.uri);
  };

  // (the pages open before now)
  for (const doc of vscode.workspace.textDocuments) opened(doc);
  return vscode.Disposable.from(
    problems,
    vscode.languages.registerDefinitionProvider(selector, places('vscode.executeDefinitionProvider')),
    vscode.languages.registerDeclarationProvider(selector, places('vscode.executeDeclarationProvider')),
    vscode.languages.registerTypeDefinitionProvider(selector, places('vscode.executeTypeDefinitionProvider')),
    vscode.languages.registerImplementationProvider(selector, places('vscode.executeImplementationProvider')),
    vscode.languages.registerReferenceProvider(selector, {
      provideReferences: async (doc, at) => (await ask<vscode.Location[]>(doc, 'vscode.executeReferenceProvider', at))?.map((l) => new vscode.Location(toPage(l.uri), l.range)),
    }),
    vscode.languages.registerHoverProvider(selector, {
      provideHover: async (doc, at) => {
        const hovers = await ask<vscode.Hover[]>(doc, 'vscode.executeHoverProvider', at);
        if (!hovers?.length) return undefined;
        return new vscode.Hover(
          hovers.flatMap((h) => h.contents),
          hovers.find((h) => h.range)?.range,
        );
      },
    }),
    vscode.languages.registerDocumentHighlightProvider(selector, {
      provideDocumentHighlights: (doc, at) => ask<vscode.DocumentHighlight[]>(doc, 'vscode.executeDocumentHighlights', at),
    }),
    vscode.languages.registerDocumentSymbolProvider(selector, {
      provideDocumentSymbols: async (doc) => {
        const symbols = await ask<Array<vscode.SymbolInformation | vscode.DocumentSymbol>>(doc, 'vscode.executeDocumentSymbolProvider');
        return symbols?.map((s) => ('location' in s ? new vscode.SymbolInformation(s.name, s.kind, s.containerName, new vscode.Location(toPage(s.location.uri), s.location.range)) : s)) as vscode.SymbolInformation[] | vscode.DocumentSymbol[] | undefined;
      },
    }),
    vscode.languages.registerFoldingRangeProvider(selector, {
      provideFoldingRanges: (doc) => ask<vscode.FoldingRange[]>(doc, 'vscode.executeFoldingRangeProvider'),
    }),
    vscode.languages.onDidChangeDiagnostics((e) => {
      const changed = new Set(e.uris.map(String));
      for (const page of openPages()) {
        const file = pages.fileOf(page);
        if (file && changed.has(file.toString())) showProblems(page);
      }
    }),
    vscode.workspace.onDidOpenTextDocument(opened),
    vscode.workspace.onDidCloseTextDocument((doc) => doc.uri.scheme === SCHEME && problems.delete(doc.uri)),
  );
}
