import CryptoKit
import DeviceCheck
import ExpoModulesCore

// Apple App Attest for Firebase App Check. Firebase signs a hash of RAW bytes:
//   attestation: SHA256(challenge)            assertion: SHA256(artifact + challenge)
// so JS passes those bytes base64-encoded and this module decodes them before hashing.
// (@expo/app-integrity hashes the UTF-8 of a string, which cannot carry Firebase's binary challenge.)
public class AppAttestModule: Module {
  private let service = DCAppAttestService.shared

  public func definition() -> ModuleDefinition {
    Name("AppAttest")

    Constant("isSupported") {
      return service.isSupported
    }

    AsyncFunction("generateKeyAsync") { () async throws -> String in
      try self.requireSupported()
      do {
        return try await self.service.generateKey()
      } catch {
        throw AppAttestException.from(error)
      }
    }

    AsyncFunction("attestKeyAsync") { (keyId: String, clientDataBase64: String) async throws -> String in
      try self.requireSupported()
      let hash = try AppAttestModule.hash(clientDataBase64)
      do {
        return try await self.service.attestKey(keyId, clientDataHash: hash).base64EncodedString()
      } catch {
        throw AppAttestException.from(error)
      }
    }

    AsyncFunction("generateAssertionAsync") { (keyId: String, clientDataBase64: String) async throws -> String in
      try self.requireSupported()
      let hash = try AppAttestModule.hash(clientDataBase64)
      do {
        return try await self.service.generateAssertion(keyId, clientDataHash: hash).base64EncodedString()
      } catch {
        throw AppAttestException.from(error)
      }
    }
  }

  private func requireSupported() throws {
    guard service.isSupported else {
      throw AppAttestException("not supported on this device", code: "ERR_APP_ATTEST_UNSUPPORTED")
    }
  }

  private static func hash(_ base64: String) throws -> Data {
    guard let data = Data(base64Encoded: base64) else {
      throw AppAttestException("clientData is not valid base64", code: "ERR_APP_ATTEST_INVALID_INPUT")
    }
    return Data(SHA256.hash(data: data))
  }
}

internal final class AppAttestException: Exception {
  init(_ message: String, code: String) {
    super.init(name: "AppAttestException", description: "[AppAttest] \(message)", code: code)
  }

  static func from(_ error: Error) -> AppAttestException {
    guard let dc = error as? DCError else {
      return AppAttestException(error.localizedDescription, code: "ERR_APP_ATTEST_UNKNOWN")
    }
    switch dc.code {
    case .featureUnsupported: return AppAttestException("not supported on this device", code: "ERR_APP_ATTEST_UNSUPPORTED")
    case .invalidInput: return AppAttestException("invalid input", code: "ERR_APP_ATTEST_INVALID_INPUT")
    case .invalidKey: return AppAttestException("invalid key", code: "ERR_APP_ATTEST_INVALID_KEY")
    case .serverUnavailable: return AppAttestException("Apple server unavailable", code: "ERR_APP_ATTEST_SERVER_UNAVAILABLE")
    case .unknownSystemFailure: return AppAttestException(dc.localizedDescription, code: "ERR_APP_ATTEST_SYSTEM_FAILURE")
    @unknown default: return AppAttestException(dc.localizedDescription, code: "ERR_APP_ATTEST_UNKNOWN")
    }
  }
}
