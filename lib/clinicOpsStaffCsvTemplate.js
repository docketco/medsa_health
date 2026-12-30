// The CSV template a newly-approved clinic's practice manager gets, so
// they can bulk-import their own staff on ClinicOps right after their
// first login. Matches exactly what handleStaffBulkFile in
// ClinicOpsApp.jsx reads (full_name/role/department required; email
// required for the password reset link; date_of_birth required for
// doctors; epc_link+hkid required for doctors and nurse-flagged
// clinic_assistants) - one shared constant so this can't drift out of
// sync with what that import actually parses.
export const CLINIC_OPS_STAFF_CSV_TEMPLATE = `full_name,role,department,email,date_of_birth,is_nurse,epc_link,hkid,registration_number,registration_expiry,sex,schemes
Dr. Jane Doe,doctor,General Practice,jane.doe@example.com,1985-03-12,,EPC-12345,A1234567,MCHK-12345,2027-12-31,F,
Mary Chan,clinic_assistant,Nursing,mary.chan@example.com,,true,EPC-67890,B2345678,,,F,
John Lee,clinic_assistant,Front Desk,john.lee@example.com,,,,,,,,
`

export function clinicOpsStaffCsvTemplateBase64() {
  return Buffer.from(CLINIC_OPS_STAFF_CSV_TEMPLATE, 'utf-8').toString('base64')
}
