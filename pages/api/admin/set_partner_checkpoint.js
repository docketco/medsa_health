import { createClient } from '@supabase/supabase-js'
import { generateApiKey, hashApiKey } from '../../../lib/apiAuth'
import { sendEmail } from '../../../lib/email'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Real onboarding checkpoints for both partner-relationship paths - an
// out-of-network TPA clinic (external_clinics) and a fully partnered
// insurer (insurance_companies). Neither is a real relationship until all
// three are true, same as any real platform partnership (contract, tech
// integration, payment terms) before it goes live - see
// activate_tpa_clinic.js and approve_insurer.js, which both refuse to
// activate until this endpoint has set all three.
const TABLES = { tpa_clinic: 'external_clinics', insurer: 'insurance_companies' }

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { entityType, id, checkpoint } = req.body || {}
  const table = TABLES[entityType]
  if (!table || !id) return res.status(400).json({ status: 'ERROR', message: 'entityType (tpa_clinic|insurer) and id are required.' })

  const { data: entity, error: findErr } = await supabase.from(table).select('*').eq('id', id).maybeSingle()
  if (findErr || !entity) return res.status(404).json({ status: 'ERROR', message: 'Partner not found.' })

  if (checkpoint === 'contract') {
    // Per your call: a typed name alone used to be enough to mark this
    // done - now the same "date -> document -> signatory name -> saved"
    // gate as every other contract flow (renewals included).
    const { signedByName, docPath } = req.body || {}
    if (!signedByName?.trim()) return res.status(400).json({ status: 'ERROR', message: 'signedByName is required.' })
    if (!docPath) return res.status(400).json({ status: 'ERROR', message: 'Upload the signed contract before confirming.' })
    const { error } = await supabase.from(table).update({
      contract_signed_at: new Date().toISOString(), contract_signed_by: signedByName.trim(), contract_doc_url: docPath,
    }).eq('id', id)
    if (error) return res.status(500).json({ status: 'ERROR', message: error.message })
    return res.status(200).json({ status: 'OK' })
  }

  if (checkpoint === 'integration') {
    // The real "connect to their API" step - issues an actual api_clients
    // credential, same mechanism as an insurer paying to call the
    // adjudication engine directly (create_api_client.js). Whichever
    // system (the TPA clinic's own portal integration, or the insurer's
    // backend) needs to authenticate against Medsa's API gets this key.
    const name = entity.clinic_name || entity.name
    const contactEmail = entity.contact_email
    const apiKey = generateApiKey()
    // Only an insurer's key gets scoped to its own insurance_plans -
    // that's what api/v1/eligibility.js and adjudicate.js check before
    // answering. A TPA clinic serves patients across many different
    // insurers by design (that's the entire point of the out-of-network
    // path), so its key is deliberately left unscoped here rather than
    // locked to one insurer it has no real relationship with.
    const { data: apiClient, error: apiErr } = await supabase.from('api_clients').insert({
      name, contact_email: contactEmail || null, api_key_hash: hashApiKey(apiKey),
      insurer_company_name: entityType === 'insurer' ? name : null,
      onboarded_by: 'medsa-admin', status: 'active',
    }).select().maybeSingle()
    if (apiErr) return res.status(500).json({ status: 'ERROR', message: apiErr.message })
    const { error } = await supabase.from(table).update({
      integration_configured_at: new Date().toISOString(), api_client_id: apiClient.id,
    }).eq('id', id)
    if (error) return res.status(500).json({ status: 'ERROR', message: error.message })
    return res.status(200).json({ status: 'OK', apiKey })
  }

  if (checkpoint === 'payment') {
    // Same hardening as the contract checkpoint above - requires the real
    // document (signed terms, an invoice schedule, whatever they actually
    // exchanged), proof a typed note alone never was. Per your call, the
    // note itself is optional - it was blocking Confirm even when the
    // uploaded document already said everything needed.
    const { note, docPath } = req.body || {}
    if (!docPath) return res.status(400).json({ status: 'ERROR', message: 'Upload the payment terms document before confirming.' })
    const { error } = await supabase.from(table).update({
      payment_confirmed_at: new Date().toISOString(), payment_note: note?.trim() || null, payment_doc_url: docPath,
    }).eq('id', id)
    if (error) return res.status(500).json({ status: 'ERROR', message: error.message })

    // Per your call: an invoice after payment is confirmed, not just a
    // status flip - the same uploaded document, emailed as an attachment
    // (downloadable right there) and logged so there's a real history,
    // not only a single payment_confirmed_at timestamp. Insurer-only -
    // a TPA clinic (frozen, non-live path) has no insurer_payment_history
    // row to attach this to.
    if (entityType === 'insurer' && entity.contact_email) {
      const { data: fileData } = await supabase.storage.from('partner-contracts').download(docPath)
      const attachments = fileData ? [{ filename: docPath.split('/').pop(), content: Buffer.from(await fileData.arrayBuffer()).toString('base64') }] : []
      const emailResult = await sendEmail({
        to: entity.contact_email,
        subject: `Medsa Health - payment terms confirmed for ${entity.name}`,
        html: `<p>Hi ${entity.contact_name || 'there'},</p><p>This confirms Medsa has recorded payment terms for ${entity.name}.${note?.trim() ? ` Note: "${note.trim()}".` : ''} The document on file is attached for your records.</p>`,
        attachments,
      })
      await supabase.from('insurer_payment_history').insert({
        company_id: id, payment_type: 'payment_terms_checkpoint', note: note?.trim() || null,
        invoice_doc_url: docPath, confirmed_by: 'Medsa admin', emailed: !!emailResult.sent,
      })
    }
    return res.status(200).json({ status: 'OK' })
  }

  return res.status(400).json({ status: 'ERROR', message: 'checkpoint must be contract, integration or payment.' })
}
