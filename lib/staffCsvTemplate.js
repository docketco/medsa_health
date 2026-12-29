// The CSV template an approved institution gets - matches exactly what
// pages/api/institution/staff.js's import action reads (see its
// full_name/license_number-or-registration_number/role/email handling).
// One shared constant so the template attached to the approval email and
// the template offered on pages/institution-portal.jsx itself can never
// drift apart from each other or from what the import route actually parses.
export const STAFF_CSV_TEMPLATE = `full_name,role,email,license_number
Dr. Jane Doe,Doctor,jane.doe@example.com,MCHK-12345
John Smith,Paramedic,john.smith@example.com,EMT-98765
`

export function staffCsvTemplateBase64() {
  return Buffer.from(STAFF_CSV_TEMPLATE, 'utf-8').toString('base64')
}
