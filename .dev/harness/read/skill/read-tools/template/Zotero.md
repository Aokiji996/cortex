---
title: "{{ title | replace("/", "-") | replace("\\", "-") }}"
citekey: "{{ citekey }}"
zotero_item_key: "{{ key }}"
item_type: "{{ itemType }}"
date: "{{ date }}"
doi: "{{ DOI }}"
url: "{{ url }}"
tags:
  - paper
---
{% set pdfURI = annotations[0].attachment.desktopURI.replace("select", "open-pdf") if ((annotations or []).length > 0 and annotations[0].attachment and annotations[0].attachment.desktopURI) else (attachment.desktopURI.replace("select", "open-pdf") if (attachment and attachment.desktopURI) else (attachments[0].desktopURI.replace("select", "open-pdf") if (attachments and attachments.length > 0 and attachments[0].desktopURI) else "")) %}# {{ title }}{% if pdfURI %}  []({{ pdfURI }}?page=1){% endif %}
{% if pdfURI %}[📄 Open PDF in Zotero]({{ pdfURI }}){% else %}[Show in Zotero]({{ desktopURI }}){% endif %}

```dataviewjs
const el = dv.container;
el.empty();

// Read current values
const current = dv.current();
const currentStatus = (current.status || 'no read').toString().trim();
const currentRate = parseInt(current.rate) || 0;
const currentIR = parseInt(current["interesting_rate"]) || 0;
const currentAIScore = parseInt(current["ai_score"]) || 0;
const currentCodeUrlRaw = (current["code_url"] ?? 'None').toString().trim();
const currentCodeUrl = currentCodeUrlRaw && currentCodeUrlRaw.toLowerCase() !== 'none' ? currentCodeUrlRaw : '';
const currentProjectUrlRaw = (current["project_url"] ?? 'None').toString().trim();
const currentProjectUrl = currentProjectUrlRaw && currentProjectUrlRaw.toLowerCase() !== 'none' ? currentProjectUrlRaw : '';

// Update a field in the paper state section
async function updateField(fieldName, newValue) {
    const filePath = app.workspace.getActiveFile()?.path || dv.current()?.file?.path || dv.currentFilePath;
    const file = app.vault.getAbstractFileByPath(filePath);
    if (!file) return;

    const safeName = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^>\\s*${safeName}::.*$`, 'm');

    const content = await app.vault.read(file);
    const newLine = `> ${fieldName}:: ${newValue}`;
    const newContent = regex.test(content)
        ? content.replace(regex, newLine)
        : content;

    if (newContent !== content) {
        await app.vault.modify(file, newContent);
    }
}

// --- Styles ---
const style = el.createEl('style');
style.textContent = `
.pc-widget {
    display: flex; flex-direction: column; gap: 10px;
    padding: 14px 18px; border-radius: 10px;
    background: var(--background-secondary);
    border: 1px solid var(--background-modifier-border);
    max-width: 420px;
}
.pc-row {
    display: flex; align-items: center; gap: 10px;
}
.pc-label {
    font-size: 0.8em; font-weight: 600;
    color: var(--text-muted); min-width: 65px;
    text-transform: uppercase; letter-spacing: 0.5px;
}
.pc-pills { display: flex; gap: 6px; }
.pc-pill {
    padding: 4px 12px; border-radius: 16px; font-size: 0.8em;
    cursor: pointer; border: 1px solid var(--background-modifier-border);
    background: var(--background-primary); color: var(--text-normal);
    transition: all 0.15s ease; user-select: none;
}
.pc-pill:hover { border-color: var(--interactive-accent); color: var(--interactive-accent); }
.pc-pill.active-noread  { background: var(--text-muted); color: var(--text-on-accent); border-color: var(--text-muted); }
.pc-pill.active-reading  { background: var(--interactive-accent); color: var(--text-on-accent); border-color: var(--interactive-accent); }
.pc-pill.active-finished { background: #2ea043; color: white; border-color: #2ea043; }
.pc-stars { display: flex; gap: 2px; }
.pc-star {
    font-size: 1.4em; cursor: pointer; line-height: 1;
    user-select: none; transition: transform 0.1s ease;
}
.pc-star:hover { transform: scale(1.25); }
.pc-star.filled { color: #f5a623; }
.pc-star.empty  { color: var(--text-faint); }
.pc-code-link {
    font-size: 0.9em;
    color: var(--text-accent);
    text-decoration: underline;
    word-break: break-all;
}
.pc-code-none {
    font-size: 0.9em;
    color: var(--text-faint);
}
`;

// --- Widget ---
const widget = el.createEl('div', { cls: 'pc-widget' });

// Status row
const statusRow = widget.createEl('div', { cls: 'pc-row' });
statusRow.createEl('span', { text: 'Status', cls: 'pc-label' });
const pills = statusRow.createEl('div', { cls: 'pc-pills' });

const statuses = [
    { value: 'no read', label: '🕓 No Read', cls: 'active-noread' },
    { value: 'reading', label: '📖 Reading', cls: 'active-reading' },
    { value: 'finished', label: '✅ Finished', cls: 'active-finished' }
];
statuses.forEach(s => {
    const pill = pills.createEl('span', {
        text: s.label,
        cls: 'pc-pill' + (currentStatus === s.value ? ' ' + s.cls : '')
    });
    pill.addEventListener('click', () => {
        pills.querySelectorAll('.pc-pill').forEach(p => p.className = 'pc-pill');
        pill.classList.add(s.cls);
        updateField('status', s.value);
    });
});

// Star row builder with hover preview + instant click
function buildStarRow(label, initialValue, fieldName) {
    let val = initialValue;
    const row = widget.createEl('div', { cls: 'pc-row' });
    row.createEl('span', { text: label, cls: 'pc-label' });
    const starsEl = row.createEl('div', { cls: 'pc-stars' });
    const stars = [];
    function setVisual(n) {
        stars.forEach((s, i) => {
            s.textContent = i < n ? '★' : '☆';
            s.className = 'pc-star ' + (i < n ? 'filled' : 'empty');
        });
    }
    for (let i = 1; i <= 10; i++) {
        const star = starsEl.createEl('span', {
            text: i <= val ? '★' : '☆',
            cls: 'pc-star ' + (i <= val ? 'filled' : 'empty')
        });
        star.addEventListener('click', () => {
            val = i;
            setVisual(i);
            updateField(fieldName, i);
        });
        stars.push(star);
    }
    starsEl.addEventListener('mouseover', (e) => {
        const t = e.target.closest('.pc-star');
        if (!t) return;
        setVisual(stars.indexOf(t) + 1);
    });
    starsEl.addEventListener('mouseout', () => setVisual(val));
}

buildStarRow('Rate', currentRate, 'rate');
buildStarRow('Interest', currentIR, 'interesting_rate');
buildStarRow('AI Score', currentAIScore, 'ai_score');

const codeRow = widget.createEl('div', { cls: 'pc-row' });
codeRow.createEl('span', { text: 'Code', cls: 'pc-label' });
if (currentCodeUrl) {
    const link = codeRow.createEl('a', { text: currentCodeUrl, cls: 'pc-code-link' });
    link.href = currentCodeUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
} else {
    codeRow.createEl('span', { text: 'None', cls: 'pc-code-none' });
}

const projectRow = widget.createEl('div', { cls: 'pc-row' });
projectRow.createEl('span', { text: 'Project', cls: 'pc-label' });
if (currentProjectUrl) {
    const link = projectRow.createEl('a', { text: currentProjectUrl, cls: 'pc-code-link' });
    link.href = currentProjectUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
} else {
    projectRow.createEl('span', { text: 'None', cls: 'pc-code-none' });
}
```

{%- set bibType = "misc" -%}
{%- if itemType == "journalArticle" or itemType == "preprint" -%}
  {%- set bibType = "article" -%}
{%- elif itemType == "conferencePaper" -%}
  {%- set bibType = "inproceedings" -%}
{%- elif itemType == "book" -%}
  {%- set bibType = "book" -%}
{%- elif itemType == "bookSection" -%}
  {%- set bibType = "incollection" -%}
{%- elif itemType == "thesis" -%}
  {%- set bibType = "phdthesis" -%}
{%- elif itemType == "report" -%}
  {%- set bibType = "techreport" -%}
{%- endif %}

````ad-info
title: BibTeX
collapse: closed

```text
@{{ bibType }}{ {{ citekey }},
  title = { {{ title }} },
  author = { {%- for creator in (creators or []) -%}{% if creator.name %}{{ creator.name }}{% else %}{{ creator.lastName }}{% if creator.firstName %}, {{ creator.firstName }}{% endif %}{% endif %}{% if not loop.last %} and {% endif %}{%- endfor -%} },
{%- if bibType == "article" %}
  journal = { {{ publicationTitle or repository or archive or itemType }} },
{%- elif bibType == "inproceedings" %}
  booktitle = { {{ proceedingsTitle or conferenceName or publicationTitle or itemType }} },
{%- elif bibType == "book" %}
  publisher = { {{ publisher or repository or itemType }} },
{%- elif bibType == "incollection" %}
  booktitle = { {{ bookTitle or publicationTitle or itemType }} },
{%- elif bibType == "phdthesis" %}
  school = { {{ university or publisher or repository or itemType }} },
{%- elif bibType == "techreport" %}
  institution = { {{ institution or publisher or repository or itemType }} },
{%- endif %}
{%- if volume %}
  volume = { {{ volume }} },
{%- endif %}
{%- if issue %}
  number = { {{ issue }} },
{%- endif %}
{%- if pages %}
  pages = { {{ pages }} },
{%- endif %}
{%- if date %}
  year = { {{ date }} },
{%- endif %}
{%- if DOI %}
  doi = { {{ DOI }} },
{%- endif %}
{%- if url %}
  url = { {{ url }} }
{%- endif %}
}
```
````

```ad-summary
title: Abstract
collapse: closed

{{ abstractNote }}
```

## Core components
{% persist "core_components" %}
{% if not _retained.core_components %}

{% endif %}
{% endpersist %}
## Highlights & Annotations
{% if (annotations or []).length > 0 %}
{%- for annotation in (annotations or []) %}

```ad-quote
title: Highlight {{ loop.index }}
collapse: open

“{% if annotation.annotatedText %}{{ annotation.annotatedText }}{% else %}(no highlighted text){% endif %}”[]({{ annotation.attachment.desktopURI.replace("select", "open-pdf") }}?{% if annotation.pageLabel %}page={{ annotation.pageLabel }}&{% endif %}annotation={{ annotation.id }}){%- if annotation.comment %}

**Note:** {{ annotation.comment }}{%- endif %}{%- if annotation.imageRelativePath %}

![[{{ annotation.imageRelativePath }}]]{%- endif %}
```
{%- endfor %}
{% else %}
```ad-note
title: Highlights & Annotations

_No annotations found for this item._
```
{% endif %}

## Contents
{% persist "contents" %}
{% if not _retained.contents %}

{% endif %}
{% endpersist %}


{% persist "review" %}
{% if not _retained.review %}

{% endif %}
{% endpersist %}

{% persist "paper_state" %}
{% if not _retained.paper_state %}
%%
> status:: no read
> rate:: 0
> interesting_rate:: 0
> ai_score:: 0
> code_url:: None
> project_url:: None
%%
{% endif %}
{% endpersist %}
