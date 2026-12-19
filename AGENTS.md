# pi-composer

A custom input editor for Pi, loaded as an extension from `src/index.ts`.

## Vision

> Make Pi as pleasant to write in as it is to read.

- **Writing experience**: Make a one-line reply effortless and a long message
  easy to revise. Typing should feel immediate, the cursor should move
  predictably and changes should be easy to undo.

- **Visual design**: Give the editor a clean, considered appearance. Use
  spacing, alignment and contrast to make the draft and cursor stand out in a
  busy conversation. Keep the line being edited steady as hints and previews
  appear and disappear.

- **Simplicity**: Choose defaults that work well without configuration. Show new
  actions when they become useful. If an interaction feels awkward, simplify it
  before adding a mode or setting.

- **Consistent interactions**: Design paste, attachments and recall together. A
  screenshot should look and behave the same whether pasted, retrieved from the
  queue or recalled from history.

- **Message integrity**:
  - Let people browse history without disturbing the draft.
  - Preserve text and attachments when collapsing or restoring content.
  - If anything is missing, show exactly what needs fixing before sending.

- **Pi integration and independence**: Preserve Pi's familiar editing controls.
  Deliver a great editing experience without requiring other extensions. When
  installed together, they should feel like parts of one application.

Keep `README.md` features current: concise bullets grouped by user task.

## Design

| Component   | Owns                              |
| ----------- | --------------------------------- |
| Composer    | The draft                         |
| Pi          | Delivery, sessions and navigation |
| Presentable | How the conversation reads        |

**Read the [editor design](.agents/context/design.md)** before proposing,
changing or reviewing editor behavior, layout or integration with Pi,
Presentable or Rex. It includes review cases.

Before changing editor input, layout, state, submission, queue recovery or
recall, read the
[editor architecture and Pi integration notes](.agents/context/pi.md). For
visual and implementation examples, see the
[extension references](.agents/context/references.md).

## Development

| Task           | Command                                |
| -------------- | -------------------------------------- |
| Set up         | `mise install` then `mise run install` |
| After changes  | `mise run fix` then `mise run check`   |
| Try the editor | `mise run demo`                        |

The demo starts Pi in a temporary home with only Composer and no model. Use
`mise run demo -- --sample` for simulated replies. Add `--presentable` to load
`../pi-presentable` or `--light` for the light theme.

**Pi packages:** Pi provides them at runtime. List those imported by `src/` as
peer dependencies and pin exact versions for development.

**Get approval before** adding automated tests, installing into a daily Pi
profile or using a live provider.
