# UI contract: template audience (047)

Admin console, English. Check at 390 px and 1440 px.

## Templates list — `components/template/list/*`

- Each card and row: the creator mark on the tile's corner (the agents'
  `Mark.vue`: filled for yours, initials for someone else's, none for an
  unrecorded creator or the Owner's own seen by the Owner), and an audience
  badge: **Private**, **Administrators**, **Users**.
- Above the list, for an Administrator with templates of their own: **All N /
  Mine M**, the agents' filter. Not for the Owner.

## Create — `components/template/create/Provider.vue`; Install — `templateInstall/Provider.vue`

A segmented choice **Who sees it**: Private (selected) · Administrators ·
Users, with one line under it saying what the selected one means.

## Template page — `components/template/item/*`

- Under the title: "Your template" / "by «name»" / "creator not recorded" /
  "created by a removed account", and the audience badge.
- For the creator and the Owner: the **Who sees it** control; changing it
  saves at once.
- For anybody else: every edit control is hidden or disabled with "Only
  «name» or the Owner can change this template."

## The warning — `components/template/AudienceWarning.vue`

On `TEMPLATE_AUDIENCE_HAS_USER_AGENTS`:

> **Users have agents built from this template**
> «agent» («owner»), … They keep running and stay theirs unless you deny them.
> [Cancel] [Change, keep the agents] [Deny these agents]

**Deny** asks once more with the number of agents, then resends `deny`.
