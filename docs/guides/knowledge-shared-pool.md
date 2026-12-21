# Knowledge bases that still share one index

A knowledge base normally has a retrieval instance of its own. A base created
before that, and not yet moved (`migrationState` is not `done`), still reads
the index it shared with every other such base: the shared pool. This page
says what Ranch does so that a search of one pooled base does not answer with
another base's content, and what it cannot do.

## What is filtered

The pool is asked with no base named, and answers with whatever matched.
Ranch filters the answer by the sources of the base that was asked
(`KnowledgeService`, RANCH-79):

- **Passages** (`query_knowledge`, the agent's lookup): a passage is kept only
  when a Source row of the asked base answers for it, by the row's id, its
  name or its address. A passage of another base, or one no row answers for,
  is dropped. A passage of the asked base always resolves this way, so nothing
  of that base is hidden.
- **Facts** (graph relations): a relation names no document it could be
  checked against, so a pooled base returns none.
- **The written answer** (the console's test bench, `POST
  /knowledges/:id/query`): a sentence cannot be filtered after it is written.
  It is shown only when every document it names is the asked base's own.
  Otherwise the answer is withheld with the reason `shared_pool`.
- **The graph** (the Graph tab, `GET /knowledges/:id/graph` and
  `/graph/labels`, `list_knowledge_graph_labels`): an entity names no document
  either. The graph of a pooled base is refused with `409
  KNOWLEDGE_SHARED_POOL_GRAPH` until the base has its own index.
- An agent attached to several pooled bases is answered once per base, each
  filtered to its own sources, instead of once for all of them.

A base on its own instance is not filtered: what that instance holds is the
base's own.

So a pooled base answers thinner than it did: fewer passages, no facts, and
sometimes no written answer. All of it comes back when the base has moved to
its own instance.

## What is left: two files of one name

The pool knows a text or a URL source by its Source row's id, which is unique.
It knows an **uploaded file by its file name**, which is unique only inside
one base.

If two pooled bases each hold an upload with the same file name
(`manual.pdf` in both), a passage of either file resolves in both bases, and
a search of one may return a passage of the other's file. Ranch cannot tell
them apart from what the pool reports.

This ends for a base when it moves to its own instance. Until then:

- move the bases that hold confidential uploads first;
- or rename one of the two files before it is uploaded again, so their names
  differ.

`knowledge.isolation.spec.ts` holds a case that pins this residual, so that a
change which closes it shows up as a failing test to update.
