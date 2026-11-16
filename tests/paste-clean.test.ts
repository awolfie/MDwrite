// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { cleanPastedHtml, isCodeEditorHtml, isRichPaste } from '../src/renderer/src/editor/paste-clean'

/** Output is already normalised by the cleaner; only trim. */
function norm(html: string): string {
  return html.trim()
}

function clean(html: string): { html: string; lost: string[] } {
  const r = cleanPastedHtml(html)
  return { html: norm(r.html), lost: r.lost }
}

// ---------------------------------------------------------------------------
// Realistic clipboard fixtures
// ---------------------------------------------------------------------------

const WORD_HEAD = `<html xmlns:v="urn:schemas-microsoft-com:vml"
xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:w="urn:schemas-microsoft-com:office:word"
xmlns:m="http://schemas.microsoft.com/office/2004/12/omml"
xmlns="http://www.w3.org/TR/REC-html40">

<head>
<meta http-equiv=Content-Type content="text/html; charset=utf-8">
<meta name=ProgId content=Word.Document>
<meta name=Generator content="Microsoft Word 15">
<meta name=Originator content="Microsoft Word 15">
<link rel=File-List href="file:///C:/Users/me/AppData/Local/Temp/msohtmlclip1/01/clip_filelist.xml">
<!--[if gte mso 9]><xml>
 <o:OfficeDocumentSettings>
  <o:AllowPNG/>
 </o:OfficeDocumentSettings>
</xml><![endif]-->
<style>
<!--
 /* Style Definitions */
 p.MsoNormal, li.MsoNormal, div.MsoNormal
	{mso-style-unhide:no;margin:0in;font-size:11.0pt;font-family:"Calibri",sans-serif;}
p.MsoListParagraphCxSpFirst
	{margin-left:.5in;mso-add-space:auto;}
-->
</style>
</head>

<body lang=EN-US style='tab-interval:.5in'>
<!--StartFragment-->`

const WORD_TAIL = `<!--EndFragment-->
</body>

</html>`

const word = (fragment: string): string => WORD_HEAD + fragment + WORD_TAIL

/** One Word list paragraph the way Word 2016 emits it. */
function wordLi(opts: {
  cls?: string
  level: number
  lfo: number
  marker: string
  font?: string
  text: string
  list?: number
}): string {
  const font = opts.font ?? 'Symbol'
  return `<p class=${opts.cls ?? 'MsoListParagraphCxSpMiddle'} style='margin-left:${0.25 + 0.25 * opts.level}in;text-indent:-.25in;mso-list:l${opts.list ?? 0} level${opts.level} lfo${opts.lfo}'><![if !supportLists]><span style='font-family:${font};mso-fareast-font-family:${font};mso-bidi-font-family:${font}'><span style='mso-list:Ignore'>${opts.marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>${opts.text}<o:p></o:p></p>\n`
}

// ---------------------------------------------------------------------------

describe('Word lists', () => {
  it('converts a bullet list (Symbol bullet)', () => {
    const html = word(
      wordLi({ cls: 'MsoListParagraphCxSpFirst', level: 1, lfo: 1, marker: '·', text: 'Apples' }) +
        wordLi({ level: 1, lfo: 1, marker: '·', text: 'Pears' }) +
        wordLi({ cls: 'MsoListParagraphCxSpLast', level: 1, lfo: 1, marker: '·', text: 'Plums' })
    )
    const r = clean(html)
    expect(r.html).toBe('<ul><li>Apples</li><li>Pears</li><li>Plums</li></ul>')
    expect(r.lost).toEqual([]) // list indentation and marker fonts are not "lost"
  })

  it('converts numbered lists with nested levels', () => {
    const html = word(
      wordLi({ cls: 'MsoListParagraphCxSpFirst', level: 1, lfo: 1, marker: '1.', font: 'inherit', text: 'One' }) +
        wordLi({ level: 2, lfo: 1, marker: 'a.', font: 'inherit', text: 'Sub a' }) +
        wordLi({ level: 2, lfo: 1, marker: 'b.', font: 'inherit', text: 'Sub b' }) +
        wordLi({ level: 1, lfo: 1, marker: '2.', font: 'inherit', text: 'Two' }) +
        wordLi({ cls: 'MsoListParagraphCxSpLast', level: 1, lfo: 1, marker: '3.', font: 'inherit', text: 'Three' })
    )
    const r = clean(html)
    expect(r.html).toBe(
      '<ol><li>One<ol><li>Sub a</li><li>Sub b</li></ol></li><li>Two</li><li>Three</li></ol>'
    )
    expect(r.lost).toEqual([])
  })

  it('nests bullets (Courier New "o") under numbers and returns to level 1', () => {
    const html = word(
      wordLi({ level: 1, lfo: 3, marker: '1.', font: 'inherit', text: 'First' }) +
        wordLi({ level: 2, lfo: 3, marker: 'o', font: '"Courier New"', text: 'Nested bullet' }) +
        wordLi({ level: 3, lfo: 3, marker: '§', font: 'Wingdings', text: 'Deep' }) +
        wordLi({ level: 1, lfo: 3, marker: '2.', font: 'inherit', text: 'Second' })
    )
    expect(clean(html).html).toBe(
      '<ol><li>First<ul><li>Nested bullet<ul><li>Deep</li></ul></li></ul></li><li>Second</li></ol>'
    )
  })

  it('treats different lfo ids as separate lists', () => {
    const html = word(
      wordLi({ level: 1, lfo: 1, marker: '1.', font: 'inherit', text: 'A1' }) +
        wordLi({ level: 1, lfo: 1, marker: '2.', font: 'inherit', text: 'A2' }) +
        wordLi({ level: 1, lfo: 2, marker: '1.', font: 'inherit', text: 'B1' }) +
        wordLi({ level: 1, lfo: 2, marker: '2.', font: 'inherit', text: 'B2' })
    )
    expect(clean(html).html).toBe('<ol><li>A1</li><li>A2</li></ol><ol><li>B1</li><li>B2</li></ol>')
  })

  it('splits a list around a normal paragraph and keeps the numbering via start', () => {
    const html = word(
      wordLi({ level: 1, lfo: 1, marker: '1.', font: 'inherit', text: 'One' }) +
        `<p class=MsoNormal>Interlude<o:p></o:p></p>\n` +
        wordLi({ level: 1, lfo: 1, marker: '2.', font: 'inherit', text: 'Two' })
    )
    expect(clean(html).html).toBe(
      '<ol><li>One</li></ol><p>Interlude</p><ol start="2"><li>Two</li></ol>'
    )
  })

  it('keeps inline formatting inside list items', () => {
    const html = word(
      wordLi({ level: 1, lfo: 1, marker: '·', text: '<b>Bold</b> item with <i>style</i>' })
    )
    expect(clean(html).html).toBe('<ul><li><strong>Bold</strong> item with <em>style</em></li></ul>')
  })

  it('also handles <!--[if !supportLists]--> comment style markers', () => {
    const html = word(
      `<p class=MsoListParagraph style='text-indent:-.25in;mso-list:l0 level1 lfo1'><!--[if !supportLists]--><span style='mso-list:Ignore'>•<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span><!--[endif]-->Item</p>`
    )
    expect(clean(html).html).toBe('<ul><li>Item</li></ul>')
  })
})

describe('Word headings, titles and quotes', () => {
  it('maps MsoTitle / MsoSubtitle / MsoQuote and keeps real headings', () => {
    const html = word(`<p class=MsoTitle>My Title<o:p></o:p></p>
<p class=MsoSubtitle>My Subtitle<o:p></o:p></p>
<h1><span style='font-size:16.0pt'>Heading One</span></h1>
<h2>Heading Two<o:p></o:p></h2>
<p class=MsoQuote>Quoted line one<o:p></o:p></p>
<p class=MsoQuote>Quoted line two<o:p></o:p></p>
<p class=MsoIntenseQuote>Intense<o:p></o:p></p>
<p class=MsoNormal>Body<o:p></o:p></p>`)
    expect(clean(html).html).toBe(
      '<h1>My Title</h1><h2>My Subtitle</h2><h1>Heading One</h1><h2>Heading Two</h2>' +
        '<blockquote><p>Quoted line one</p><p>Quoted line two</p><p>Intense</p></blockquote><p>Body</p>'
    )
  })
})

describe('Word inline formatting', () => {
  it('keeps bold/italic, reports fonts + colors + underline', () => {
    const html = word(
      `<p class=MsoNormal><b style='mso-bidi-font-weight:normal'>Bold</b> and <i style='mso-bidi-font-style:normal'>italic</i> and <u>underlined</u> and <span style='color:#C00000'>red</span> in <span style='font-family:"Arial",sans-serif'>Arial</span>.<o:p></o:p></p>`
    )
    const r = clean(html)
    expect(r.html).toBe(
      '<p><strong>Bold</strong> and <em>italic</em> and underlined and red in Arial.</p>'
    )
    expect(r.lost).toEqual(['fonts', 'colors', 'underline'])
  })

  it('does not report link colour/underline, black text colours or windowtext', () => {
    const html = word(
      `<p class=MsoNormal>See <a href="https://example.com/x"><span style='color:#0563C1'>the site</span></a> and <a href="https://example.org"><u><span style='color:#0563C1'>another</span></u></a> and <span style='color:windowtext'>text</span> <span style='color:black'>black</span> <span style='color:#000000'>b2</span> <span style='color:rgb(0, 0, 0)'>b3</span> <span style='color:auto'>b4</span><o:p></o:p></p>`
    )
    const r = clean(html)
    expect(r.html).toBe(
      '<p>See <a href="https://example.com/x">the site</a> and <a href="https://example.org">another</a> and text black b2 b3 b4</p>'
    )
    expect(r.lost).toEqual([])
  })

  it('reports highlighting, alignment, indentation; keeps super/subscript', () => {
    const html = word(
      `<p class=MsoNormal align=center style='text-align:center'>Centered<o:p></o:p></p>
<p class=MsoNormal style='margin-left:.5in'>Indented<o:p></o:p></p>
<p class=MsoNormal><span style='mso-highlight:yellow'>Marked</span> x<sup>2</sup> H<sub>2</sub>O<o:p></o:p></p>`
    )
    const r = clean(html)
    expect(r.html).toBe('<p>Centered</p><p>Indented</p><p>Marked x<sup>2</sup> H<sub>2</sub>O</p>')
    expect(r.lost).toEqual(['highlighting', 'alignment', 'indentation'])
  })

  it('drops Word spacing paragraphs and normalises &nbsp;', () => {
    const html = word(
      `<p class=MsoNormal>First&nbsp;&nbsp; paragraph&nbsp;here<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoNormal><span style='font-size:11.0pt'>&nbsp;</span></p>
<p class=MsoNormal>Second<o:p>&nbsp;</o:p></p>`
    )
    expect(clean(html).html).toBe('<p>First paragraph here</p><p>Second</p>')
  })

  it('reports font sizes only when they differ', () => {
    const same = clean(
      word(
        `<p class=MsoNormal><span style='font-size:12.0pt'>a</span></p><p class=MsoNormal><span style='font-size:12.0pt'>b</span></p>`
      )
    )
    expect(same.lost).toEqual([])
    const differ = clean(
      word(
        `<p class=MsoNormal><span style='font-size:12.0pt'>a</span> <span style='font-size:20.0pt'>b</span></p>`
      )
    )
    expect(differ.lost).toEqual(['font sizes'])
    expect(clean('<p><font size="4">big</font></p>').lost).toEqual(['font sizes'])
  })
})

describe('Word code, images, tables', () => {
  it('turns consecutive monospace paragraphs into one code block', () => {
    const line = (t: string): string =>
      `<p class=MsoNormal><span style='font-family:Consolas'>${t}</span><o:p></o:p></p>\n`
    const html = word(
      `<p class=MsoNormal>Before<o:p></o:p></p>\n` +
        line('function f() {') +
        line('&nbsp;&nbsp;return a &lt; b;') +
        `<p class=MsoNormal><span style='font-family:Consolas'><o:p>&nbsp;</o:p></span></p>\n` +
        line('}') +
        `<p class=MsoNormal>After<o:p></o:p></p>`
    )
    const r = clean(html)
    expect(r.html).toBe(
      '<p>Before</p><pre><code>function f() {\n  return a &lt; b;\n\n}</code></pre><p>After</p>'.replace(/\n/g, '\n')
    )
    expect(r.lost).toEqual([])
  })

  it('turns inline monospace spans into <code>', () => {
    const html = word(
      `<p class=MsoNormal>Run <span style='font-family:"Courier New"'>npm test</span> now<o:p></o:p></p>`
    )
    expect(clean(html).html).toBe('<p>Run <code>npm test</code> now</p>')
  })

  it('converts v:imagedata without an <img>, keeps the real img when present', () => {
    const vmlOnly = word(
      `<p class=MsoNormal><!--[if gte vml 1]><v:shape id="Picture_x0020_1" type="#_x0000_t75" style='width:100pt;height:50pt'><v:imagedata src="file:///C:/Users/me/AppData/Local/Temp/msohtmlclip1/01/clip_image001.png" o:title="Logo"/></v:shape><![endif]--></p>`
    )
    expect(clean(vmlOnly).html).toBe(
      '<p><img src="file:///C:/Users/me/AppData/Local/Temp/msohtmlclip1/01/clip_image001.png" alt="Logo"></p>'
    )

    const both = word(
      `<p class=MsoNormal><!--[if gte vml 1]><v:shape id="Picture_x0020_1"><v:imagedata src="file:///C:/Users/me/clip_image001.png" o:title="Logo"/></v:shape><![endif]--><![if !vml]><img width=100 height=50 src="file:///C:/Users/me/clip_image002.png" alt="Logo" v:shapes="Picture_x0020_1"><![endif]></p>`
    )
    expect(clean(both).html).toBe('<p><img src="file:///C:/Users/me/clip_image002.png" alt="Logo"></p>')
  })

  it('keeps table structure, promotes bold first row to header, removes colgroup', () => {
    const html = word(`<table class=MsoTableGrid border=1 cellspacing=0 cellpadding=0 style='border-collapse:collapse;border:none'>
 <tr>
  <td width=200 valign=top style='width:150.0pt;border:solid windowtext 1.0pt;background:#D9E2F3;padding:0in 5.4pt 0in 5.4pt'><p class=MsoNormal><b>Name</b><o:p></o:p></p></td>
  <td width=200 valign=top style='width:150.0pt;border:solid windowtext 1.0pt;background:#D9E2F3;padding:0in 5.4pt 0in 5.4pt'><p class=MsoNormal><b><span style='font-family:"Calibri"'>Qty</span></b><o:p></o:p></p></td>
 </tr>
 <tr>
  <td width=200 valign=top style='width:150.0pt;border:solid windowtext 1.0pt'><p class=MsoNormal>Apple<o:p></o:p></p></td>
  <td width=200 valign=top style='width:150.0pt;border:solid windowtext 1.0pt'><p class=MsoNormal>3<o:p></o:p></p></td>
 </tr>
</table>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>`)
    const r = clean(html)
    expect(r.html).toBe(
      '<table><tbody><tr><th><p>Name</p></th><th><p>Qty</p></th></tr><tr><td><p>Apple</p></td><td><p>3</p></td></tr></tbody></table>'
    )
    expect(r.lost).toEqual(['fonts', 'other'])
  })

  it('promotes <thead> td cells to th and drops <col>', () => {
    const html = `<table><colgroup><col width="50"><col width="50"></colgroup><thead><tr><td>A</td><td>B</td></tr></thead><tbody><tr><td colspan="2">x</td></tr></tbody></table>`
    expect(clean(html).html).toBe(
      '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td colspan="2">x</td></tr></tbody></table>'
    )
  })
})

describe('Google Docs', () => {
  const GDOCS_SPAN =
    'font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:400;font-style:normal;font-variant:normal;text-decoration:none;vertical-align:baseline;white-space:pre;white-space:pre-wrap;'

  it('does not make the docs-internal-guid wrapper bold', () => {
    const html = `<meta charset='utf-8'><meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b3c4d-7fff-1234-abcd-0123456789ab"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span style="${GDOCS_SPAN}">Hello world</span></p></b>`
    const r = clean(html)
    expect(r.html).toBe('<p>Hello world</p>')
    expect(r.lost).toEqual(['fonts']) // Arial; black colour and transparent bg are ignored
  })

  it('maps span styles to strong / em / s / code and reports underline + colour', () => {
    const html = `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-xyz"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;">
<span style="font-size:11pt;font-family:Arial;font-weight:700;">Bold</span><span style="font-size:11pt;font-family:Arial;"> </span><span style="font-size:11pt;font-family:Arial;font-style:italic;">italic</span><span style="font-size:11pt;font-family:Arial;"> </span><span style="font-size:11pt;font-family:Arial;text-decoration:line-through;">gone</span><span style="font-size:11pt;font-family:Arial;"> </span><span style="font-size:11pt;font-family:Arial;font-weight:700;font-style:italic;">both</span><span style="font-size:11pt;font-family:Arial;"> </span><span style="font-size:11pt;font-family:'Courier New',monospace;">code</span><span style="font-size:11pt;font-family:Arial;"> </span><span style="font-size:11pt;font-family:Arial;color:#ff0000;text-decoration:underline;-webkit-text-decoration-skip:none;">red under</span>
</p></b>`
    const r = clean(html)
    expect(r.html).toBe(
      '<p><strong>Bold</strong> <em>italic</em> <s>gone</s> <strong><em>both</em></strong> <code>code</code> red under</p>'
    )
    expect(r.lost).toEqual(['fonts', 'colors', 'underline'])
  })

  it('does not bold headings, converts google redirect links, ignores weight 400 on b', () => {
    const html = `<meta charset='utf-8'><h1 dir="ltr" style="line-height:1.38;margin-top:20pt;margin-bottom:6pt;"><span style="font-size:20pt;font-family:Arial;color:#000000;font-weight:700;">Title</span></h1><p dir="ltr"><a href="https://www.google.com/url?q=https://example.com/page&amp;sa=D&amp;source=editors&amp;ust=1&amp;usg=AOvVaw" style="text-decoration:none;"><span style="font-size:11pt;font-family:Arial;color:#1155cc;text-decoration:underline;">link</span></a><b style="font-weight:400"> plain</b></p>`
    const r = clean(html)
    expect(r.html).toBe('<h1>Title</h1><p><a href="https://example.com/page">link</a> plain</p>')
    expect(r.lost).toEqual(['fonts']) // heading size vs body size is not a "difference"
  })

  it('converts a table whose first row is all bold to a header row', () => {
    const cell = (t: string, bold: boolean): string =>
      `<td style="border-left:solid #000000 1pt;vertical-align:top;padding:5pt 5pt 5pt 5pt;overflow:hidden;overflow-wrap:break-word;"><p dir="ltr" style="line-height:1.2;margin-top:0pt;margin-bottom:0pt;"><span style="font-size:11pt;font-family:Arial;color:#000000;font-weight:${bold ? 700 : 400};">${t}</span></p></td>`
    const html = `<meta charset='utf-8'><div dir="ltr" style="margin-left:0pt;" align="left"><table style="border:none;border-collapse:collapse;"><colgroup><col width="100" /><col width="100" /></colgroup><tbody><tr style="height:0pt">${cell('H1', true)}${cell('H2', true)}</tr><tr style="height:0pt">${cell('a', false)}${cell('b', false)}</tr></tbody></table></div>`
    const r = clean(html)
    expect(r.html).toBe(
      '<table><tbody><tr><th><p>H1</p></th><th><p>H2</p></th></tr><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table>'
    )
  })

  it('reads aria-checked checklist items', () => {
    const html = `<meta charset='utf-8'><ul style="margin-top:0;"><li aria-checked="true" style="list-style-type:none;"><p dir="ltr"><span style="font-size:11pt;">Done</span></p></li><li aria-checked="false" style="list-style-type:none;"><p dir="ltr"><span style="font-size:11pt;">Todo</span></p></li></ul>`
    expect(clean(html).html).toBe(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Done</p></li><li data-type="taskItem" data-checked="false"><p>Todo</p></li></ul>'
    )
  })
})

describe('Web pages and LibreOffice', () => {
  it('handles centered text and <mark>, strips scripts/styles/comments', () => {
    const html = `<html><head><title>Page</title><style>p{color:red}</style><script>alert(1)</script></head><body><!--StartFragment--><div class="hero" style="text-align:center"><h2 id="x">Welcome</h2><p>Some <mark>highlighted</mark> text</p></div><center>Centered para</center><!-- a comment --><!--EndFragment--></body></html>`
    const r = clean(html)
    expect(r.html).toBe('<h2>Welcome</h2><p>Some highlighted text</p><p>Centered para</p>')
    expect(r.lost).toEqual(['highlighting', 'alignment'])
  })

  it('turns inline-only divs into paragraphs and unwraps containers', () => {
    const html = `<section><article><div>First<br>line two</div><div><div>Nested one</div><div>Nested two</div></div>Loose text<div>Tail</div></article></section>`
    expect(clean(html).html).toBe(
      '<p>First<br>line two</p><p>Nested one</p><p>Nested two</p><p>Loose text</p><p>Tail</p>'
    )
  })

  it('maps style-based web markup and keeps links and images', () => {
    const html = `<p style="font-weight:bold">All bold</p><p>A <span style="font-style: italic">slanted</span> and <span style="font-weight:600">semi</span> word, <span style="text-decoration: line-through underline">both</span>.</p><p><a href="https://example.com" title="Ex" style="color:red;text-decoration:underline" onclick="x()">link</a> <img src="https://example.com/a.png" alt="A" width="10" height="10" style="border:0"></p>`
    const r = clean(html)
    expect(r.html).toBe(
      '<p><strong>All bold</strong></p><p>A <em>slanted</em> and <strong>semi</strong> word, <s>both</s>.</p><p><a href="https://example.com" title="Ex">link</a> <img src="https://example.com/a.png" alt="A"></p>'
    )
    expect(r.lost).toEqual(['underline'])
  })

  it('handles LibreOffice output', () => {
    const html = `<html><head><meta http-equiv="content-type" content="text/html; charset=utf-8"/><title></title><meta name="generator" content="LibreOffice 7.5.1.2 (Linux)"/><style type="text/css">@page { size: 8.5in 11in; margin: 0.79in } p { margin-bottom: 0.1in; line-height: 115% }</style></head><body lang="en-US" link="#000080" vlink="#800000" dir="ltr"><h1 class="western"><a name="__RefHeading___Toc1"></a>Heading</h1><p align="justify" style="margin-bottom: 0.25cm; line-height: 115%"><font face="Liberation Serif, serif"><font size="3" style="font-size: 12pt">Text with <b>bold</b> and <font face="Liberation Mono, monospace">mono</font>.</font></font></p><ul><li><p style="margin-bottom: 0cm">Item</p></li></ul></body></html>`
    const r = clean(html)
    expect(r.html).toBe(
      '<h1>Heading</h1><p>Text with <strong>bold</strong> and <code>mono</code>.</p><ul><li><p>Item</p></li></ul>'
    )
    expect(r.lost).toEqual(['fonts', 'font sizes', 'alignment'])
  })

  it('converts GitHub-style task lists', () => {
    const html = `<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled checked> Done thing</li><li class="task-list-item"><input type="checkbox" disabled> Open thing</li></ul>`
    expect(clean(html).html).toBe(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">Done thing</li><li data-type="taskItem" data-checked="false">Open thing</li></ul>'
    )
  })

  it('keeps <pre> blocks and ignores colours inside code', () => {
    const html = `<pre style="background:#f5f5f5"><code class="language-js hljs"><span style="color:#d73a49">const</span> a = <span style="color:#005cc5">1</span>;\n  b();</code></pre>`
    const r = clean(html)
    expect(r.html).toBe('<pre><code class="language-js">const a = 1;\n  b();</code></pre>')
    expect(r.lost).toEqual([])
  })

  it('strips javascript: links and unwraps anchors without href', () => {
    const html = `<p><a href="javascript:alert(1)">bad</a> <a name="top">anchor</a> <a href="#_Toc123">toc</a> <a href="mailto:a@b.c">mail</a></p>`
    expect(clean(html).html).toBe('<p>bad anchor toc <a href="mailto:a@b.c">mail</a></p>')
  })
})

describe('plain content', () => {
  it('<p>hello</p> has no lost formatting', () => {
    const r = cleanPastedHtml('<p>hello</p>')
    expect(r.html).toBe('<p>hello</p>')
    expect(r.lost).toEqual([])
  })

  it('handles empty input and bare text', () => {
    expect(cleanPastedHtml('')).toEqual({ html: '', lost: [] })
    expect(cleanPastedHtml('   ')).toEqual({ html: '', lost: [] })
    expect(cleanPastedHtml('just text')).toEqual({ html: 'just text', lost: [] })
  })

  it('escapes text content safely', () => {
    expect(clean('<p>a &lt; b &amp; c</p>').html).toBe('<p>a &lt; b &amp; c</p>')
  })

  it('reports lost items uniquely and in the declared order', () => {
    const html = `<p style="text-align:right;margin-left:20px"><span style="color:red;font-family:Georgia">a</span><span style="color:blue;font-family:Verdana">b</span><u>c</u><sup>d</sup></p>`
    expect(cleanPastedHtml(html).lost).toEqual([
      'fonts',
      'colors',
      'underline',
      'alignment',
      'indentation'
    ])
  })
})

describe('isRichPaste', () => {
  it('is false for plain wrappers and empty input', () => {
    expect(isRichPaste('')).toBe(false)
    expect(isRichPaste('plain text')).toBe(false)
    expect(isRichPaste('<p>hello</p>')).toBe(false)
    expect(isRichPaste('<meta charset="utf-8"><div>hello<br>world</div>')).toBe(false)
    expect(isRichPaste('<html><body><!--StartFragment--><span>x</span><!--EndFragment--></body></html>')).toBe(false)
    expect(isRichPaste('<p>a</p><p>b</p>')).toBe(false)
  })

  it('is true for structure, marks and droppable formatting', () => {
    expect(isRichPaste('<p>hello <b>there</b></p>')).toBe(true)
    expect(isRichPaste('<h2>Title</h2>')).toBe(true)
    expect(isRichPaste('<ul><li>x</li></ul>')).toBe(true)
    expect(isRichPaste('<p><a href="https://x.y">x</a></p>')).toBe(true)
    expect(isRichPaste('<img src="https://x.y/a.png">')).toBe(true)
    expect(isRichPaste('<p><span style="color:red">x</span></p>')).toBe(true)
    expect(isRichPaste('<p style="text-align:center">x</p>')).toBe(true)
  })
})

describe('isCodeEditorHtml', () => {
  it('recognises syntax-coloured HTML from code editors', () => {
    // Visual Studio: one <pre> with an inline font and coloured spans.
    expect(
      isCodeEditorHtml(
        '<html><body><!--StartFragment--><pre style="font-family:Cascadia Mono;font-size:13px;color:#dadada;background:#1e1e1e;">' +
          '<span style="color:#569cd6;"># Display Module</span>\r\n\r\nThe display module <span style="font-weight:bold;">**provides**</span> it.\r\n' +
          '</pre><!--EndFragment--></body></html>'
      )
    ).toBe(true)
    // VS Code: nested divs in a white-space: pre container.
    expect(
      isCodeEditorHtml(
        '<meta charset="utf-8"><div style="color: #cccccc;background-color: #1f1f1f;font-family: Consolas, \'Courier New\', monospace;font-weight: normal;font-size: 14px;line-height: 19px;white-space: pre;">' +
          '<div><span style="color: #569cd6;font-weight: bold;"># Title</span></div><br><div><span style="color: #cccccc;">- item</span></div></div>'
      )
    ).toBe(true)
    // JetBrains IDEs.
    expect(isCodeEditorHtml('<pre style="background-color:#2b2b2b;color:#a9b7c6;font-family:\'JetBrains Mono\',monospace;"># x</pre>')).toBe(true)
  })

  it('is false for documents, web pages and empty input', () => {
    expect(isCodeEditorHtml('')).toBe(false)
    expect(isCodeEditorHtml('<p>plain</p>')).toBe(false)
    expect(isCodeEditorHtml('<p>text</p><pre>code</pre>')).toBe(false)
    expect(isCodeEditorHtml('<pre style="font-family:Consolas">x</pre><h1>Title</h1>')).toBe(false)
    expect(isCodeEditorHtml('<div style="font-family:Consolas"><a href="https://x.y">link</a></div>')).toBe(false)
    expect(isCodeEditorHtml('<p style="font-family:Calibri"># not code</p>')).toBe(false)
  })
})

describe('superscript, subscript and keyboard keys', () => {
  it('keeps <sup>, <sub> and <kbd>, and converts vertical-align spans', () => {
    expect(clean('<p>x<sup>2</sup> H<sub>2</sub>O <kbd>Ctrl</kbd></p>')).toEqual({
      html: '<p>x<sup>2</sup> H<sub>2</sub>O <kbd>Ctrl</kbd></p>',
      lost: []
    })
    expect(clean('<p>E=mc<span style="vertical-align:super">2</span></p>').html).toBe('<p>E=mc<sup>2</sup></p>')
  })
})
