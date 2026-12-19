#include <aws/lambda-runtime/runtime.h>
#include <nlohmann/json.hpp>
#include <iostream>
#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdlib>
#include "appcheck/jwks_cache.hpp"
#include "appcheck/verify.hpp"
#include "handlers/settlement_logic.hpp"

using namespace aws::lambda_runtime;

std::string base64_decode(const std::string& encoded) {
    return encoded;
}

cashcage::HttpRequest parseLambdaEvent(const std::string& payload) {
    cashcage::HttpRequest request;

    try {
        auto event = nlohmann::json::parse(payload);

        if (event.contains("requestContext") && event["requestContext"].contains("http")) {
            const auto& http = event["requestContext"]["http"];

            if (http.contains("method")) {
                request.method = http["method"].get<std::string>();
            }

            if (http.contains("path")) {
                request.path = http["path"].get<std::string>();
            }
        }

        if (event.contains("body")) {
            if (!event["body"].is_null()) {
                request.body = event["body"].get<std::string>();

                if (event.contains("isBase64Encoded") &&
                    event["isBase64Encoded"].get<bool>()) {
                    request.body = base64_decode(request.body);
                }
            }
        }

        if (event.contains("headers") && event["headers"].is_object()) {
            for (auto& [key, value] : event["headers"].items()) {
                if (value.is_string()) {
                    request.headers[key] = value.get<std::string>();
                }
            }
        }

        if (request.path.empty()) {
            request.path = "/";
        }

        if (request.method.empty()) {
            request.method = "GET";
        }

    } catch (const std::exception& e) {
        std::cerr << "[Lambda] Error parsing event: " << e.what() << std::endl;
        request.method = "GET";
        request.path = "/";
    }

    return request;
}

invocation_response createLambdaResponse(const cashcage::HttpResponse& response) {
    nlohmann::json lambdaResponse;

    lambdaResponse["statusCode"] = response.statusCode;

    nlohmann::json headers;
    for (const auto& [key, value] : response.headers) {
        headers[key] = value;
    }
    lambdaResponse["headers"] = headers;

    lambdaResponse["body"] = response.body;

    lambdaResponse["isBase64Encoded"] = false;

    return invocation_response::success(
        lambdaResponse.dump(),
        "application/json"
    );
}

std::string headerValue(const cashcage::HttpRequest& request, const std::string& lowerName) {
    for (const auto& [key, value] : request.headers) {
        std::string lowered = key;
        std::transform(lowered.begin(), lowered.end(), lowered.begin(),
                       [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        if (lowered == lowerName) return value;
    }
    return "";
}

// Version headers are self-reported and only logged; no decision reads them.
std::string truncated(const std::string& value) {
    return value.substr(0, 32);
}

int64_t nowSeconds() {
    return std::chrono::duration_cast<std::chrono::seconds>(
               std::chrono::system_clock::now().time_since_epoch()).count();
}

// One key cache per container, shared by the startup prefetch and every request.
cashcage::appcheck::JwksCache& appCheckCache() {
    static cashcage::appcheck::JwksCache cache;
    return cache;
}

// Verifies the App Check token of a settlement request and logs one verdict line.
// Returns true when the request must be refused (enforce mode only).
bool appCheckRefuses(const cashcage::HttpRequest& httpRequest) {
    using namespace cashcage::appcheck;
    const Mode mode = modeFromEnv(std::getenv("APPCHECK_MODE"));
    const std::string token = headerValue(httpRequest, "x-firebase-appcheck");
    const int64_t now = nowSeconds();

    const Result result = safeVerify([&]() { return appCheckCache().verify(token, now); });

    const char* verdict = result.verdict == Verdict::Valid     ? "VALID"
                          : result.verdict == Verdict::Missing ? "MISSING"
                                                               : "INVALID";
    nlohmann::json line = {
        {"appcheck", verdict},
        {"reason", result.reason},
        {"appVersion", truncated(headerValue(httpRequest, "x-app-version"))},
        {"platform", truncated(headerValue(httpRequest, "x-app-platform"))},
        {"sub", result.sub},
        {"mode", mode == Mode::Enforce ? "enforce" : "monitor"}
    };
    std::cout << line.dump(-1, ' ', false, nlohmann::json::error_handler_t::replace) << std::endl;

    return shouldRefuse(mode, result);
}

invocation_response handler(invocation_request const& request) {
    try {
        std::cout << "[Lambda] Received event" << std::endl;

        cashcage::HttpRequest httpRequest = parseLambdaEvent(request.payload);

        std::cout << "[Lambda] Method: " << httpRequest.method
                  << ", Path: " << httpRequest.path << std::endl;

        if (httpRequest.method == "POST" && httpRequest.path == "/settlements/optimal" &&
            appCheckRefuses(httpRequest)) {
            cashcage::HttpResponse refused(401, nlohmann::json({{"error", "app_check_failed"}}).dump());
            cashcage::addCorsHeaders(refused);
            return createLambdaResponse(refused);
        }

        cashcage::HttpResponse httpResponse = cashcage::handleRequest(httpRequest);

        std::cout << "[Lambda] Response status: " << httpResponse.statusCode << std::endl;

        return createLambdaResponse(httpResponse);

    } catch (const std::exception& e) {
        std::cerr << "[Lambda] Unhandled error: " << e.what() << std::endl;

        nlohmann::json errorResponse = {
            {"statusCode", 500},
            {"headers", {
                {"Content-Type", "application/json"},
                {"Access-Control-Allow-Origin", "*"}
            }},
            {"body", nlohmann::json({
                {"error", "Internal server error"},
                {"message", e.what()}
            }).dump()},
            {"isBase64Encoded", false}
        };

        return invocation_response::success(
            errorResponse.dump(),
            "application/json"
        );
    }
}

int main() {
    std::cout << "[Lambda] Cash Cage Settlement Service starting..." << std::endl;

    // Fetch the App Check keys during init so the first request of a fresh container verifies
    // without a fetch (bug-773). A failure only means the first request fetches later.
    bool prefetched = false;
    try {
        prefetched = appCheckCache().prefetch(nowSeconds());
    } catch (...) {
    }
    std::cout << "[Lambda] JWKS prefetch: " << (prefetched ? "ok" : "failed") << std::endl;
    std::cout << "[Lambda] Waiting for invocations..." << std::endl;

    run_handler(handler);

    return 0;
}
