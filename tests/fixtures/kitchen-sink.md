---
title: Kitchen sink
tags: [a, b]
---

# Heading 1

Setext heading
--------------

### Heading 3 with `code` and *emphasis*

A paragraph with **bold**, *italic*, ***both***, ~~strike~~, `inline code`, and a
[link](https://example.com "Example") plus an autolink <https://commonmark.org>.
Snake_case_words and 5 * 3 = 15 and a literal \*star\* and AT&T &amp; friends.
Line with a hard break\
next line, and an HTML <kbd>Ctrl</kbd> tag.

![An image](images/pic one.png "Title")

> A quote
>
> > Nested quote with a list:
> > - one
> > - two

- Bullet one
- Bullet two
  - Nested bullet
    1. Deep ordered
- Bullet three

* Star list right after a dash list

1. First
2. Second
3) Paren list

7. Starts at seven
8. Eight

- [ ] Task to do
- [x] Task done
  - [ ] Nested task

Loose list:

- Item one

- Item two

```js
const x = `template`;
console.log(x)
```

    indented code

~~~
fence with ``` inside
~~~

---

| Left | Center | Right | None |
| :--- | :----: | ----: | ---- |
| a    | **b**  | `c|d` | e \| f |
| g<br>h | | | |

<div align="center">
  <b>Raw HTML block</b>
</div>

Reference [link][ref] and [another] one.

[ref]: https://example.com/ref "Ref title"
[another]: <https://example.com/with space>
