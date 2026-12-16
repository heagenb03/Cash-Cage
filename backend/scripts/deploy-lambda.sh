#!/bin/bash
set -e

ENVIRONMENT=${1:-dev}

echo "Deploying to environment: $ENVIRONMENT"
echo "======================================"

if [ -z "$ALARM_EMAIL" ]; then
  echo "ALARM_EMAIL is not set; export it to the throttle-alarm address and re-run."
  exit 1
fi

# Required, never defaulted: a default would silently revert an enforced Lambda on a routine redeploy.
if [ -z "$APPCHECK_MODE" ]; then
  echo "APPCHECK_MODE is not set; export APPCHECK_MODE=monitor or APPCHECK_MODE=enforce and re-run."
  exit 1
fi
if [ "$APPCHECK_MODE" != "monitor" ] && [ "$APPCHECK_MODE" != "enforce" ]; then
  echo "APPCHECK_MODE must be monitor or enforce (got: $APPCHECK_MODE)."
  exit 1
fi
echo "App Check mode: $APPCHECK_MODE"

# Change to backend directory if not already there
cd "$(dirname "$0")/.."

# Build
echo "Building..."
sam build --use-container

# Deploy
echo ""
echo "Deploying to AWS..."
sam deploy \
  --config-env $ENVIRONMENT \
  --resolve-s3 \
  --resolve-image-repos \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides "Environment=$ENVIRONMENT AlarmEmail=$ALARM_EMAIL AppCheckMode=$APPCHECK_MODE" \
  --no-fail-on-empty-changeset

# Get Function URL. The stack has no URL output (template.yaml exports only the
# function's ARN and name), so read the name from the stack and ask Lambda for the
# URL config directly (bug-049).
echo ""
echo "Retrieving Function URL..."
FUNCTION_NAME=$(aws cloudformation describe-stacks \
  --stack-name dealr-backend-$ENVIRONMENT \
  --query 'Stacks[0].Outputs[?OutputKey==`SettlementFunctionName`].OutputValue' \
  --output text 2>/dev/null || echo "")
FUNCTION_URL=""
if [ -n "$FUNCTION_NAME" ] && [ "$FUNCTION_NAME" != "None" ]; then
  FUNCTION_URL=$(aws lambda get-function-url-config \
    --function-name "$FUNCTION_NAME" \
    --query FunctionUrl \
    --output text 2>/dev/null || echo "")
fi

if [ -n "$FUNCTION_URL" ]; then
    echo ""
    echo "==========================================="
    echo "Deployment complete!"
    echo "==========================================="
    echo ""
    echo "Function URL: $FUNCTION_URL"
    echo ""
    echo "Test the deployment:"
    echo "  curl $FUNCTION_URL/health"
    echo ""
    echo "Update frontend/.env.$ENVIRONMENT with:"
    echo "  EXPO_PUBLIC_API_BASE_URL=$FUNCTION_URL"
    echo ""
else
    echo ""
    echo "Deployment complete!"
    echo "Note: Could not retrieve Function URL automatically."
    echo "Check AWS Console or run: aws cloudformation describe-stacks --stack-name dealr-backend-$ENVIRONMENT"
fi
