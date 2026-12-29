# Specification Quality Checklist: Agent connections

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-12-28
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

- No markers: every open point had a default, and all nineteen are in "Decisions taken in this spec". Rows 1 to 14 were agreed on 2026-12-28. On 2026-12-29 the product owner withdrew the default of row 5 and asked for what rows 15, 18 and 19 say; rows 1 and 12 were laid out again on the Orbit layout, which nobody asked for and the code required. The Clarifications section holds what the person said and, apart from it, what this spec proposes on top. Asked for in so many words: the person who connected confirms their own chat (15), operators keep the store as a file (18), tool servers in the user console (19). This spec's own answers, to all of which the person agreed the same day ("for now the idea is to own one's bot, not to hand it out to everyone"): everyone who reaches the agent may confirm, one chat each (15); a chat stays let in while its account reaches the agent (16); one bot per agent in place of the connection per person the person would prefer (17); a User neither opens a bot to everyone nor lets in a person without a Ranch account (5).
- The rewrite of 2026-12-29 was read by two more reviewers against both repositories. Their findings are in: a wrong code is an ordinary message, never a swallowed one; one chat per account, and no letting in on somebody else's word; a chat whose account lost reach becomes a newcomer again; the runtime asks Ranch only where Ranch said it answers, so the two releases can come in either order; choosing "everyone" stays an operator's; the promises about admin chat ids and about who sees whom were narrowed to what the code keeps. What the reviewers found in the runtime beyond this feature is filed with the team's tasks, not in this repository.
- Added on the person's word after that: saving or deleting the store of who is let in is refused while the agent runs (FR-038). It is the one file this feature blocks; the same race on an agent's memory and notes is left as it is and named in Assumptions.
- "What exists today" names files and commits. It was read from the code. The part about who a bot answers was also run, because the person doubted it: the runtime's own door spec, and three probes of its real door code set up the way Ranch deploys an agent, by three independent readers. Nothing was run in a pod or against a live bot.
- The spec was read by three independent reviewers before it was shown (buildability against the code, security and access, fidelity to the request). Their findings are in: the one-time link and the "bot already serves another agent" refusal moved out of scope, admin chat ids were closed to non-operators from the first release, and removal of people, counting of messenger messages and the runtime's say about what it can do were added.
- No requirement names a number of seconds or a cap: how long a restart takes was not measured, and the caps of FR-013 get their numbers, with reasons, in the plan.
- Telegram is named throughout: it is the subject of the first connection, not an implementation choice.
- Items marked incomplete require spec updates before `/speckit-clarify` or `/speckit-plan`
