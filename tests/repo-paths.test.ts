// Paths starting with `/` mean "from the top of the git repository", as on GitHub.
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { repoInfo } from '../src/main/fs-utils'
import { renderDocumentHtml } from '../src/renderer/src/export/document-html'
import { fromRepoRoot } from '../src/renderer/src/util/path'

describe('repoInfo', () => {
  let tmp: string
  beforeEach(async () => {
    tmp = await fs.mkdtemp(join(tmpdir(), 'mdwrite-repo-'))
    await fs.mkdir(join(tmp, 'docs', 'guide'), { recursive: true })
  })
  afterEach(() => fs.rm(tmp, { recursive: true, force: true }))

  it('finds the repository from its top folder and from subfolders', async () => {
    await fs.mkdir(join(tmp, '.git'))
    const top = await repoInfo(join(tmp, 'README.md'))
    expect(top?.up).toBe('')
    expect(top?.entries.sort()).toEqual(['.git', 'docs'])
    expect((await repoInfo(join(tmp, 'docs', 'a.md')))?.up).toBe('../')
    expect((await repoInfo(join(tmp, 'docs', 'guide', 'a.md')))?.up).toBe('../../')
  })

  it('accepts a .git file (worktrees, submodules) and stops at the nearest repository', async () => {
    await fs.mkdir(join(tmp, '.git'))
    await fs.writeFile(join(tmp, 'docs', '.git'), 'gitdir: elsewhere\n')
    expect(await repoInfo(join(tmp, 'docs', 'guide', 'a.md'))).toMatchObject({ up: '../' })
  })
})

describe('fromRepoRoot', () => {
  const repo = { up: '../', entries: ['docs', 'my pictures', 'logo.png'] }

  it('makes repository paths relative to the document', () => {
    expect(fromRepoRoot('/docs/img/a.png', repo)).toBe('../docs/img/a.png')
    expect(fromRepoRoot('/logo.png?raw=true', repo)).toBe('../logo.png?raw=true')
    expect(fromRepoRoot('/my%20pictures/a.png', repo)).toBe('../my%20pictures/a.png')
    expect(fromRepoRoot('/docs/a.png', { ...repo, up: '' })).toBe('docs/a.png')
  })

  it('leaves everything else alone', () => {
    for (const path of ['docs/a.png', '../a.png', '/home/me/a.png', '//docs/share/a.png', 'C:/docs/a.png', '\\docs\\a.png', '/', '']) {
      expect(fromRepoRoot(path, repo)).toBe(path)
    }
    expect(fromRepoRoot('/docs/a.png', null)).toBe('/docs/a.png')
  })
})

describe('export and print', () => {
  const repo = { up: '../', entries: ['res'] }
  const html = (md: string, r: typeof repo | null = repo) => renderDocumentHtml(md, { title: 'T', mode: 'print', repo: r })

  it('rewrites Markdown and HTML pictures', () => {
    expect(html('![A](/res/a.png)')).toContain('<img src="../res/a.png" alt="A" />')
    expect(html('<img alt="A" src="/res/a.png" width="200">')).toContain('<img alt="A" src="../res/a.png" width="200">')
    expect(html("<p><img src='/res/a b.png'></p>")).toContain("<img src='../res/a b.png'>")
    expect(html('<img width=20 src=/res/a.png>')).toContain('<img width=20 src="../res/a.png">')
  })

  it('leaves web pictures, code and documents outside a repository alone', () => {
    expect(html('![A](https://x.com/res/a.png)')).toContain('src="https://x.com/res/a.png"')
    expect(html('`<img src="/res/a.png">`')).toContain('src=&quot;/res/a.png&quot;')
    expect(html('![A](/res/a.png)', null)).toContain('src="/res/a.png"')
  })
})
