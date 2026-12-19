import { BasicConstraintsExtension, X509Certificate } from 'npm:@peculiar/x509@1.14.2'
import { compactVerify, decodeProtectedHeader } from 'npm:jose@6.3.1'

// Apple Root CA - G3, published at https://www.apple.com/certificateauthority/.
const appleRoot = new X509Certificate(
  'MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA=='
)

const storeKitSigning = '1.2.840.113635.100.6.11.1'
const appleIntermediate = '1.2.840.113635.100.6.2.1'

type StoreKitTransaction = {
  bundleId: string
  environment: 'Production' | 'Sandbox'
  productId: string
  type: string
  originalTransactionId: string
  signedDate: number
  revocationDate?: number
  appAccountToken?: string
}

function validAt(certificate: X509Certificate, time: number) {
  return certificate.notBefore.getTime() <= time && time <= certificate.notAfter.getTime()
}

// The hosted Edge runtime lacks the Node X509Certificate methods used by Apple's SDK.
// Use Web Crypto-backed certificate and JWS libraries with the same pinned Apple trust root.
export function createAppleVipVerifier(bundleId: string, root = appleRoot) {
  return async (proof: string): Promise<StoreKitTransaction | null> => {
    try {
      const { x5c } = decodeProtectedHeader(proof)
      if (x5c?.length !== 3 || x5c.some((certificate) => typeof certificate !== 'string')) {
        return null
      }
      const leaf = new X509Certificate(x5c[0])
      const intermediate = new X509Certificate(x5c[1])
      if (
        leaf.issuer !== intermediate.subject ||
        intermediate.issuer !== root.subject ||
        !intermediate.getExtension(BasicConstraintsExtension)?.ca ||
        leaf.getExtension(BasicConstraintsExtension)?.ca ||
        !leaf.getExtension(storeKitSigning) ||
        !intermediate.getExtension(appleIntermediate)
      ) {
        return null
      }
      const signingKey = await leaf.publicKey.export({ name: 'ECDSA', namedCurve: 'P-256' }, [
        'verify',
      ])
      const { payload } = await compactVerify(proof, signingKey, { algorithms: ['ES256'] })
      const transaction: StoreKitTransaction = JSON.parse(new TextDecoder().decode(payload))
      if (
        transaction.bundleId !== bundleId ||
        (transaction.environment !== 'Production' && transaction.environment !== 'Sandbox') ||
        !Number.isSafeInteger(transaction.signedDate) ||
        transaction.signedDate > Date.now() ||
        ![leaf, intermediate, root].every((cert) => validAt(cert, transaction.signedDate))
      ) {
        return null
      }
      const date = new Date(transaction.signedDate)
      const [leafValid, intermediateValid] = await Promise.all([
        leaf.verify({ publicKey: intermediate.publicKey, date }),
        intermediate.verify({ publicKey: root.publicKey, date }),
      ])
      return leafValid && intermediateValid ? transaction : null
    } catch {
      return null
    }
  }
}
