import { readFile } from 'node:fs/promises'
import { createAppleClient } from './lib/testflight-readiness.mjs'

const { appId } = JSON.parse(
  await readFile(new URL('./testflight-readiness-policy.json', import.meta.url))
)
const versionString = '2.0.1'
const buildNumber = process.env.IOS_BUILD_NUMBER
if (!/^\d+\.\d+$/.test(buildNumber ?? '')) throw new Error('Invalid release build number.')
const api = createAppleClient({
  issuerId: process.env.ASC_API_ISSUER_ID,
  keyId: process.env.ASC_API_KEY_ID,
  privateKeyBase64: process.env.ASC_API_KEY_P8_BASE64,
})
const link = (type, id) => ({ data: { type, id } })
const versionsPath = `/v1/apps/${appId}/appStoreVersions?filter[platform]=IOS&limit=50`
const { data: versions } = await api('GET', versionsPath)
let version = versions.find((candidate) => candidate.attributes.versionString === versionString)
const versionStatus = (entry) => entry.attributes.appVersionState ?? entry.attributes.appStoreState
console.log(
  '::notice::iOS versions ' +
    versions
      .slice(0, 5)
      .map((entry) => `${entry.attributes.versionString} ${versionStatus(entry)}`)
      .join(', ')
)
const buildFilters = new URLSearchParams({
  'filter[app]': appId,
  'filter[version]': buildNumber,
  'filter[preReleaseVersion.platform]': 'IOS',
  include: 'app,preReleaseVersion',
})
const builds = await api('GET', `/v1/builds?${buildFilters}`)
const [build] = builds.data
const buildVersion = builds.included?.find(
  (entry) =>
    entry.type === 'preReleaseVersions' &&
    entry.id === build?.relationships.preReleaseVersion?.data?.id
)
if (
  builds.data.length !== 1 ||
  build.attributes.version !== buildNumber ||
  build.attributes.processingState !== 'VALID' ||
  build.attributes.expired ||
  build.relationships.app.data.id !== appId ||
  buildVersion?.attributes.version !== versionString
) {
  throw new Error('The exact processed 2.0.1 release build could not be verified.')
}

const submittedStates = new Set([
  'WAITING_FOR_REVIEW',
  'IN_REVIEW',
  'PENDING_APPLE_RELEASE',
  'PENDING_DEVELOPER_RELEASE',
  'PROCESSING_FOR_DISTRIBUTION',
  'READY_FOR_DISTRIBUTION',
  'READY_FOR_SALE',
])
if (version && submittedStates.has(versionStatus(version))) {
  const attached = await api('GET', `/v1/appStoreVersions/${version.id}/relationships/build`)
  if (attached.data?.id !== build.id)
    throw new Error('Apple already has a different submitted build for version 2.0.1.')
  console.log(`::notice::iOS ${versionString} (${buildNumber}) is ${versionStatus(version)}.`)
  process.exit(0)
}

const active = [
  'READY_FOR_REVIEW',
  'WAITING_FOR_REVIEW',
  'IN_REVIEW',
  'PENDING_DEVELOPER_RELEASE',
  'PENDING_APPLE_RELEASE',
]
const withdrawalVersion = process.env.WITHDRAW_APP_STORE_VERSION
if (withdrawalVersion && withdrawalVersion !== '2.0.0')
  throw new Error('Only the approved withdrawal of iOS 2.0.0 is supported.')
const previous = versions.find((entry) => entry.attributes.versionString === withdrawalVersion)
if (
  !version &&
  previous &&
  ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'DEVELOPER_REJECTED'].includes(versionStatus(previous))
) {
  if (versions.some((entry) => entry.id !== previous.id && active.includes(versionStatus(entry))))
    throw new Error('Another iOS submission is active. The previous submission was not changed.')
  let editable = previous
  if (versionStatus(previous) !== 'DEVELOPER_REJECTED') {
    const path = `/v1/apps/${appId}/reviewSubmissions?filter[platform]=IOS&include=appStoreVersionForReview&limit=50`
    const { data: reviews } = await api('GET', path)
    const matches = reviews.filter(
      (entry) =>
        ['WAITING_FOR_REVIEW', 'IN_REVIEW'].includes(entry.attributes.state) &&
        entry.relationships?.appStoreVersionForReview?.data?.id === previous.id
    )
    if (matches.length !== 1)
      throw new Error('Could not uniquely verify the active App Review submission for 2.0.0.')
    const [review] = matches
    const { data: items } = await api(
      'GET',
      `/v1/reviewSubmissions/${review.id}/items?include=appStoreVersion`
    )
    if (items.length !== 1 || items[0].relationships?.appStoreVersion?.data?.id !== previous.id)
      throw new Error(
        'The previous submission contains other items and requires a separate decision.'
      )
    await api('PATCH', `/v1/reviewSubmissions/${review.id}`, {
      data: { type: 'reviewSubmissions', id: review.id, attributes: { canceled: true } },
    })
    for (let attempt = 0; attempt < 18; attempt++) {
      editable = (await api('GET', `/v1/appStoreVersions/${previous.id}`)).data
      if (versionStatus(editable) === 'DEVELOPER_REJECTED') break
      await new Promise((resolve) => setTimeout(resolve, 5000))
    }
    if (versionStatus(editable) !== 'DEVELOPER_REJECTED')
      throw new Error('Apple is still processing the withdrawal of iOS 2.0.0.')
    console.log('::notice::Apple confirmed withdrawal of iOS 2.0.0.')
  }
  const buildPath = `/v1/appStoreVersions/${editable.id}/relationships/build`
  const { data: oldBuild } = await api('GET', buildPath)
  if (oldBuild) await api('PATCH', buildPath, { data: null })
  version = (
    await api('PATCH', `/v1/appStoreVersions/${editable.id}`, {
      data: {
        type: 'appStoreVersions',
        id: editable.id,
        attributes: { versionString, releaseType: 'AFTER_APPROVAL' },
      },
    })
  ).data
  if (version.id !== editable.id || version.attributes.versionString !== versionString)
    throw new Error('Apple did not confirm the requested version update.')
}
if (versions.some((entry) => entry.id !== version?.id && active.includes(versionStatus(entry))))
  throw new Error('App Store Connect already has another iOS release in progress.')
if (!version) {
  const current = versions.find((entry) =>
    ['READY_FOR_DISTRIBUTION', 'READY_FOR_SALE'].includes(versionStatus(entry))
  )
  if (!current) throw new Error('No current App Store version was found to prepare an update.')
  version = (
    await api('POST', '/v1/appStoreVersions', {
      data: {
        type: 'appStoreVersions',
        attributes: {
          platform: 'IOS',
          versionString,
          releaseType: 'AFTER_APPROVAL',
          copyright: current.attributes.copyright,
        },
        relationships: { app: link('apps', appId) },
      },
    })
  ).data
}
if (
  ![
    'PREPARE_FOR_SUBMISSION',
    'READY_FOR_REVIEW',
    'DEVELOPER_REJECTED',
    'REJECTED',
    'METADATA_REJECTED',
  ].includes(versionStatus(version))
)
  throw new Error(`The App Store version is ${versionStatus(version)} and is not editable.`)
const attached = await api('GET', `/v1/appStoreVersions/${version.id}/relationships/build`)
if (attached.data && attached.data.id !== build.id)
  throw new Error('A different build is already attached to the App Store draft.')
if (!attached.data)
  await api(
    'PATCH',
    `/v1/appStoreVersions/${version.id}/relationships/build`,
    link('builds', build.id)
  )
console.log(`::notice::Attached iOS ${versionString} (${buildNumber}) to the App Store version.`)

if (
  versions.some(
    (entry) =>
      entry.id !== version.id &&
      ['READY_FOR_DISTRIBUTION', 'READY_FOR_SALE', 'REPLACED_WITH_NEW_VERSION'].includes(
        versionStatus(entry)
      )
  )
) {
  const localizations = (
    await api('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?limit=50`)
  ).data
  const releaseNotes =
    'Live Chat now remembers nomination commitments and reflects the fallout from alliance betrayals. You can invite and remove alliance members, leave, or dissolve an alliance in chat. This update also improves reply reliability and fixes an Ambush playback issue.'
  for (const locale of localizations.filter((entry) => entry.attributes.locale.startsWith('en-'))) {
    if (locale.attributes.whatsNew === releaseNotes) continue
    await api('PATCH', `/v1/appStoreVersionLocalizations/${locale.id}`, {
      data: {
        type: 'appStoreVersionLocalizations',
        id: locale.id,
        attributes: { whatsNew: releaseNotes },
      },
    })
  }
}
if (version.attributes.releaseType !== 'AFTER_APPROVAL') {
  await api('PATCH', `/v1/appStoreVersions/${version.id}`, {
    data: {
      type: 'appStoreVersions',
      id: version.id,
      attributes: { releaseType: 'AFTER_APPROVAL' },
    },
  })
}
const submissions = (
  await api('GET', `/v1/apps/${appId}/reviewSubmissions?filter[platform]=IOS&limit=50`)
).data
let submission
for (const draft of submissions.filter((entry) => entry.attributes.state === 'READY_FOR_REVIEW')) {
  const items = await api('GET', `/v1/reviewSubmissions/${draft.id}/items?include=appStoreVersion`)
  if (
    items.data.length === 1 &&
    items.data[0].relationships?.appStoreVersion?.data?.id === version.id
  )
    submission = draft
}
if (!submission) {
  submission = (
    await api('POST', '/v1/reviewSubmissions', {
      data: {
        type: 'reviewSubmissions',
        attributes: { platform: 'IOS' },
        relationships: { app: link('apps', appId) },
      },
    })
  ).data
  await api('POST', '/v1/reviewSubmissionItems', {
    data: {
      type: 'reviewSubmissionItems',
      relationships: {
        reviewSubmission: link('reviewSubmissions', submission.id),
        appStoreVersion: link('appStoreVersions', version.id),
      },
    },
  })
}
await api('PATCH', `/v1/reviewSubmissions/${submission.id}`, {
  data: { type: 'reviewSubmissions', id: submission.id, attributes: { submitted: true } },
})
const verified = (await api('GET', `/v1/reviewSubmissions/${submission.id}`)).data
if (
  !['WAITING_FOR_REVIEW', 'IN_REVIEW', 'COMPLETING', 'COMPLETE'].includes(verified.attributes.state)
)
  throw new Error(`Unexpected review state after submission: ${verified.attributes.state}`)
console.log(
  `::notice::iOS ${versionString} (${buildNumber}) submitted to App Review with automatic release after approval. State: ${verified.attributes.state}.`
)
