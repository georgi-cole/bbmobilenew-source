import {
  BasicConstraintsExtension,
  Extension,
  X509CertificateGenerator,
} from 'npm:@peculiar/x509@1.14.2'
import { CompactSign } from 'npm:jose@6.3.1'
import { createAppleVipVerifier } from './appleLiveVip.ts'

const bundleId = 'com.example.storekit-verification-test'
const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }
const notBefore = new Date('2024-01-01')
const notAfter = new Date('2034-01-01')
const marker = (id: string) => new Extension(id, false, Uint8Array.of(5, 0).buffer)

Deno.test('the Apple VIP verifier works with Web Crypto on the Edge runtime', async () => {
  const [rootKeys, intermediateKeys, leafKeys] = await Promise.all(
    Array.from({ length: 3 }, () => crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']))
  )
  const root = await X509CertificateGenerator.createSelfSigned({
    serialNumber: '01',
    name: 'CN=Test Root',
    notBefore,
    notAfter,
    signingAlgorithm: algorithm,
    keys: rootKeys,
    extensions: [new BasicConstraintsExtension(true, 1, true)],
  })
  const intermediate = await X509CertificateGenerator.create({
    serialNumber: '02',
    subject: 'CN=Test Intermediate',
    issuer: root.subject,
    notBefore,
    notAfter,
    signingAlgorithm: algorithm,
    publicKey: intermediateKeys.publicKey,
    signingKey: rootKeys.privateKey,
    extensions: [new BasicConstraintsExtension(true, 0, true), marker('1.2.840.113635.100.6.2.1')],
  })
  const leaf = await X509CertificateGenerator.create({
    serialNumber: '03',
    subject: 'CN=Test StoreKit Signing',
    issuer: intermediate.subject,
    notBefore,
    notAfter,
    signingAlgorithm: algorithm,
    publicKey: leafKeys.publicKey,
    signingKey: intermediateKeys.privateKey,
    extensions: [marker('1.2.840.113635.100.6.11.1')],
  })
  const x5c = [leaf, intermediate, root].map((certificate) => certificate.toString('base64'))
  const verify = createAppleVipVerifier(bundleId, root)
  const signTransaction = (environment: string, signedDate = Date.parse('2026-01-01')) =>
    new CompactSign(
      new TextEncoder().encode(
        JSON.stringify({
          bundleId,
          environment,
          signedDate,
          productId: 'vip.test',
          originalTransactionId: '1234',
          type: 'Non-Consumable',
        })
      )
    )
      .setProtectedHeader({ alg: 'ES256', x5c })
      .sign(leafKeys.privateKey)

  for (const environment of ['Sandbox', 'Production']) {
    const transaction = await verify(await signTransaction(environment))
    if (transaction?.environment !== environment) throw new Error('Expected verified transaction')
  }
  const sandbox = await signTransaction('Sandbox')
  if (await createAppleVipVerifier(bundleId)(sandbox)) throw new Error('Accepted an untrusted root')
  if (await createAppleVipVerifier('com.example.other', root)(sandbox)) {
    throw new Error('Accepted a transaction from a different app')
  }
  if (await verify(await signTransaction('Xcode'))) throw new Error('Accepted an Xcode transaction')
  if (await verify(await signTransaction('Sandbox', Date.parse('2023-01-01')))) {
    throw new Error('Accepted a signature from outside the certificate validity period')
  }
})
