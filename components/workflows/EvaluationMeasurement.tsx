'use client'

import { useState } from 'react'
import { Field } from '@/components/ui'

export function EvaluationMeasurement(){
  const [enabled,setEnabled]=useState(false)
  return <fieldset className="grid gap-2">
    <legend>Measurement</legend>
    <label><input type="checkbox" checked={enabled} onChange={event=>setEnabled(event.target.checked)}/> Include a measurement</label>
    {enabled&&<>
      <Field label="Measured value" type="number" name="measuredValue" step="any" required/>
      <Field label="Unit" name="measuredUnit" maxLength={20} required pattern=".*\S.*"/>
    </>}
  </fieldset>
}
