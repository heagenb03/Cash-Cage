cmake_minimum_required(VERSION 3.16)
project(cashcage-backend VERSION 1.0.0)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

include(FetchContent)

FetchContent_Declare(
    Crow
    GIT_REPOSITORY https://github.com/CrowCpp/Crow.git
    GIT_TAG v1.2.0
)

FetchContent_Declare(
    json
    GIT_REPOSITORY https://github.com/nlohmann/json.git
    GIT_TAG v3.11.3
)

option(BUILD_LAMBDA "Build the AWS Lambda handler" ON)

if(BUILD_LAMBDA)
    find_package(aws-lambda-runtime QUIET)

    if(NOT aws-lambda-runtime_FOUND)
        FetchContent_Declare(
            aws-lambda-runtime
            GIT_REPOSITORY https://github.com/awslabs/aws-lambda-cpp.git
            GIT_TAG v0.2.8
        )
        FetchContent_MakeAvailable(Crow json aws-lambda-runtime)
    else()
        FetchContent_MakeAvailable(Crow json)
    endif()
else()
    FetchContent_MakeAvailable(Crow json)
endif()

find_package(ortools CONFIG REQUIRED)
find_package(OpenSSL REQUIRED)
find_package(CURL REQUIRED)

set(COMMON_SOURCES
    src/solvers/milp_solver.cpp
)

# Backend
set(CROW_SOURCES
    ${COMMON_SOURCES}
    src/main.cpp
)

add_executable(cashcage-backend ${CROW_SOURCES})

target_include_directories(cashcage-backend PRIVATE
    ${CMAKE_SOURCE_DIR}/src
)

target_link_libraries(cashcage-backend PRIVATE
    Crow::Crow
    nlohmann_json::nlohmann_json
    ortools::ortools
)

if(MSVC)
    target_compile_options(cashcage-backend PRIVATE /W4)
else()
    target_compile_options(cashcage-backend PRIVATE -Wall -Wextra -pedantic)
endif()

install(TARGETS cashcage-backend DESTINATION bin)

# AWS Lambda
if(BUILD_LAMBDA)
    set(LAMBDA_SOURCES
        ${COMMON_SOURCES}
        src/appcheck/verify.cpp
        src/appcheck/jwks_cache.cpp
        src/lambda_main.cpp
    )

    add_executable(cashcage-lambda ${LAMBDA_SOURCES})

    target_include_directories(cashcage-lambda PRIVATE
        ${CMAKE_SOURCE_DIR}/src
    )

    target_link_libraries(cashcage-lambda PRIVATE
        AWS::aws-lambda-runtime
        nlohmann_json::nlohmann_json
        ortools::ortools
        OpenSSL::Crypto
        CURL::libcurl
    )

    if(MSVC)
        target_compile_options(cashcage-lambda PRIVATE /W4)
    else()
        target_compile_options(cashcage-lambda PRIVATE -Wall -Wextra -pedantic)
    endif()

    install(TARGETS cashcage-lambda DESTINATION bin)
endif()

# App Check verifier tests (OpenSSL only): cmake -DBUILD_APPCHECK_TESTS=ON, make appcheck_tests
option(BUILD_APPCHECK_TESTS "Build the App Check verifier tests" OFF)

if(BUILD_APPCHECK_TESTS)
    add_executable(appcheck_tests
        tests/appcheck_test.cpp
        src/appcheck/verify.cpp
        src/appcheck/jwks_cache.cpp
    )

    target_link_libraries(appcheck_tests PRIVATE
        nlohmann_json::nlohmann_json
        OpenSSL::Crypto
        CURL::libcurl
    )

    if(NOT MSVC)
        target_compile_options(appcheck_tests PRIVATE -Wall -Wextra -pedantic)
    endif()
endif()

# Solver tests (need OR-Tools; run in the Docker builder image): cmake -DBUILD_SOLVER_TESTS=ON, make solver_tests
option(BUILD_SOLVER_TESTS "Build the settlement solver tests" OFF)

if(BUILD_SOLVER_TESTS)
    add_executable(solver_tests
        tests/solver_test.cpp
        src/solvers/milp_solver.cpp
    )

    target_link_libraries(solver_tests PRIVATE
        ortools::ortools
    )

    if(NOT MSVC)
        target_compile_options(solver_tests PRIVATE -Wall -Wextra -pedantic)
    endif()
endif()
