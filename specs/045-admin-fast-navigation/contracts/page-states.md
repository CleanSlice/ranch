# Contract: the states of a data part

What every page of the admin console owes the operator, and what it exposes so
that a check can read it. Applies to every component in the inventory
(research R5).

## The frame

- A page's frame is everything that needs no data: the layout, the page title, the tabs, the toolbar.
- The frame is in the DOM in the first frame after the route changes.
- Controls in the frame that act on data not yet loaded are disabled, not hidden. The layout does not jump when the data arrives.

## A data part

The root element of each data part carries `data-load-state` with one of
`loading`, `shown`, `empty`, `failed`. The value comes from `partState`
(data-model.md) and from nowhere else.

| `data-load-state` | Must show | Must not show |
|---|---|---|
| `loading` | a skeleton in the shape of what is coming: `LoadingTable` with the real column headings, `LoadingRows`, `LoadingForm` or `LoadingRecord` (`admin/slices/common/components/loading`), sized so the page does not jump when the data lands | the word "Loading…" on its own, an empty state, "not found", a call to create the first item, an error |
| `shown` | the content from the store | a placeholder over or instead of the content |
| `empty` | the part's existing empty state, or "… not found" for a single record | anything while the request is open |
| `failed` | that the part could not be loaded, and a "Try again" button that asks again | an empty state, a call to create the first item |

- "Try again" calls the request's `refresh`. While it runs the part is `loading` again.
- A refresh that fails while the part is `shown` leaves it `shown` and adds one quiet line saying the list may be out of date, with the same retry.
- One part's state never decides another's: a failed filter list does not hide the rows.

## Requests

- No data request in a page component is awaited.
- Requests that do not depend on each other's answers are declared side by side, so they start together.
- A request that needs another's answer (a detail that needs the id a list returns) is the only kind that may start later, and its part is `loading` meanwhile.

## Forms

- A form whose record has not arrived shows its placeholder and has its submit disabled.
- When the record arrives the fields are filled once.
- A field the operator has changed is never overwritten by a late or repeated answer.

## What does not change

- The content of every page once loaded.
- Who may open a page and what they see on it.
- Addresses, redirects and what Back does. The agents entry point still replaces itself with the agent it lands on.
