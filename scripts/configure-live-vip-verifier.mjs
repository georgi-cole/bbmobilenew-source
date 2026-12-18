const projects = {
  'georgi-cole/bbmobilenew-source': [
    'release/testflight-live-vip-20261218',
    'iihlkqozqvannvmkfryn',
  ],
  'georgi-cole/the-big-eye-betrayals': [
    'release/testflight-betrayals-live-vip-20261218',
    'cdmimfqlytkdqiryzeat',
  ],
}

const [branch, project] = projects[process.env.GITHUB_REPOSITORY] ?? []
if (!project || process.env.GITHUB_REF !== 'refs/heads/' + branch)
  throw new Error('Live VIP provisioning is restricted to the approved internal build branch.')

const token = process.env.SUPABASE_ACCESS_TOKEN?.trim()
const serviceKey = process.env.LIVE_VIP_GOOGLE_PLAY_KEY?.trim()
if (!token || !serviceKey) {
  console.log(
    '::warning::The Android VIP verifier requires a Google Play verification key in the Supabase project.'
  )
} else {
  let credential
  try {
    credential = JSON.parse(serviceKey)
  } catch {
    throw new Error('Invalid Google Play service-account key.')
  }
  if (credential.type !== 'service_account' || !credential.client_email || !credential.private_key)
    throw new Error('Invalid Google Play service-account key.')
  const response = await fetch('https://api.supabase.com/v1/projects/' + project + '/secrets', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify([{ name: 'LIVE_VIP_GOOGLE_PLAY_KEY', value: serviceKey }]),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok)
    throw new Error(
      'Supabase rejected the Android VIP verifier configuration (' + response.status + ').'
    )
  console.log('Android VIP verification is configured for the game’s Supabase project.')
}
