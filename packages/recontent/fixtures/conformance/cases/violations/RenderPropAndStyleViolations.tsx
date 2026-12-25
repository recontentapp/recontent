import { Box, Button, Card, CardBody, Sticker } from '../../src/components'

export function RenderPropAndStyleViolations() {
  return (
    <div>
      {/* Render prop JSX: second primary Button passed inside Card's `footer` prop! */}
      {/* Also 3 Stickers inside Card -> exceeds card-max-two-stickers (info) */}
      <Card footer={<Button variant="primary">Footer prop primary</Button>}>
        <CardBody>
          <Button variant="primary">Body primary</Button>
          <Sticker>One</Sticker>
          <Sticker>Two</Sticker>
          <Sticker>Three</Sticker>
        </CardBody>
      </Card>

      {/* Card with CardBody wrapped in Box -> violates immediate depth `card-requires-immediate-body` */}
      <Card>
        <Box>
          <CardBody>Wrapped body</CardBody>
        </Box>
      </Card>

      {/* Inline style violations: linear-gradient with hex + rgb() with commas + px + numeric radius */}
      <div
        style={{
          background: 'linear-gradient(90deg, #ff0000, #000000)',
          color: 'rgb(255, 0, 0)',
          padding: '12px',
          borderRadius: 8,
        }}
      >
        Hardcoded inline styles
      </div>

      {/* Tailwind arbitrary value violations */}
      <div className="bg-[#ff0000] text-[#111111] p-[13px] rounded-[6px]">
        Hardcoded Tailwind arbitrary values
      </div>

      {/* Raw interactive HTML controls */}
      <button type="button">Raw button</button>
      <input type="text" placeholder="Raw input" />
      <dialog open>Raw dialog</dialog>
      <table>
        <tbody>
          <tr>
            <td>Raw table</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}
