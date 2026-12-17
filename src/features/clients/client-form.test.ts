import { expect,it } from 'vitest'
import { clientFields,vehicleFields,vehicleFieldsForEdit } from './client-form'

it('validates a standalone client before saving',()=>{
  expect(clientFields.safeParse({name:'Иван Петров',phone:'+7 (905) 030-65-52',notes:''}).success).toBe(true)
  expect(clientFields.safeParse({name:'',phone:'+7 (000) 000-00-00',notes:''}).success).toBe(false)
})

it('requires a complete catalog vehicle and a real region code',()=>{
  expect(vehicleFields.safeParse({brandId:'lada',modelId:'lada/2114',generationId:'lada/2114/I-2001',plate:'А 111 АА 77',notes:''}).success).toBe(true)
  expect(vehicleFields.safeParse({brandId:'lada',modelId:'',generationId:'',plate:'А 111 АА 00',notes:''}).success).toBe(false)
})

it('allows confirming a generation with the imported plate while validating replacements',()=>{
  const fields={brandId:'bmw',modelId:'bmw/3-series',generationId:'bmw/3-series/E46-1997',plate:'Без номера',notes:''}
  const edit=vehicleFieldsForEdit(fields.plate)
  expect(edit.safeParse(fields).success).toBe(true)
  expect(edit.safeParse({...fields,plate:'Номер не записан'}).success).toBe(false)
  expect(edit.safeParse({...fields,plate:'А 111 АА 77'}).success).toBe(true)
  expect(vehicleFields.safeParse(fields).success).toBe(false)
})
