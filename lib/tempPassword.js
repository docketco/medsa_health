// Shared one-time temp password generator - was duplicated as a much
// weaker inline pattern (`Temp${4 digits}!`, always the same prefix/
// suffix, ~9,000 possible values) in medsa-admin.jsx's two clinic-
// onboarding paths, while ClinicOpsApp.jsx's bulk staff import already
// used this stronger word+digits+symbol shape (~450,000 possible
// values, no fixed guessable prefix). One shared generator so every
// onboarding path - self-serve clinic-signup approval, medsa-admin's
// manual clinic onboarding, and both ClinicOps staff-onboarding paths -
// produces an equally strong one-time password.
export function generateTempPassword() {
  const words = ['Coral','Willow','Amber','Cedar','Harbor','Lotus','Maple','Ridge','Delta','Ember']
  const word = words[Math.floor(Math.random()*words.length)]
  const digits = Math.floor(1000 + Math.random()*9000)
  const symbols = ['!','#','$','%','*']
  const symbol = symbols[Math.floor(Math.random()*symbols.length)]
  return `${word}${digits}${symbol}`
}
