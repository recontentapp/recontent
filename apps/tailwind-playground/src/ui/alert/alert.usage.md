An alert stays on the page until its cause is resolved. For confirmation of something the user
just did ("Invoice sent"), use a toast instead; to block until the user decides, use an
`AlertDialog`.

| Variant       | Use for                                                      |
| ------------- | ------------------------------------------------------------ |
| `info`        | Context the user benefits from knowing, like a trial ending. |
| `success`     | A state that is now healthy, like a verified domain.         |
| `warning`     | Something that will fail if left alone.                      |
| `destructive` | Something that failed and blocks the user.                   |

Write the `title` as the outcome ("Payment failed"), and the body as the fix ("Update your card
to keep your workspace active").
