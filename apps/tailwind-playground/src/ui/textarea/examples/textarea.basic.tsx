import { Field, Textarea } from '@/ui'

export function TextareaBasic() {
  return (
    <div className="w-96">
      <Field label="Message" description="We usually answer within a day.">
        <Textarea rows={5} placeholder="Tell us what went wrong…" />
      </Field>
    </div>
  )
}
