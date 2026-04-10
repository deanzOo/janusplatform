#!/usr/bin/env bash
# JanusPlatform API smoke test
# Usage: ./scripts/api-test.sh [base_url]
# Requires: curl, jq
# Expects: control-plane running, database migrated, operator running

set -euo pipefail

BASE="${1:-http://localhost:3000}"
PASS=0
FAIL=0

green() { printf "\033[32m%s\033[0m\n" "$1"; }
red()   { printf "\033[31m%s\033[0m\n" "$1"; }
bold()  { printf "\033[1m%s\033[0m\n" "$1"; }

assert_status() {
  local desc="$1" expected="$2" actual="$3"
  if [ "$expected" = "$actual" ]; then
    green "  PASS: $desc (HTTP $actual)"
    PASS=$((PASS + 1))
  else
    red "  FAIL: $desc — expected $expected, got $actual"
    red "        Response body: $BODY"
    FAIL=$((FAIL + 1))
  fi
}

assert_json_field() {
  local desc="$1" body="$2" field="$3" expected="$4"
  local actual
  actual=$(echo "$body" | jq -r "$field")
  if [ "$actual" = "$expected" ]; then
    green "  PASS: $desc ($field = $actual)"
    PASS=$((PASS + 1))
  else
    red "  FAIL: $desc — $field expected \"$expected\", got \"$actual\""
    FAIL=$((FAIL + 1))
  fi
}

assert_json_missing() {
  local desc="$1" body="$2" field="$3"
  local val
  val=$(echo "$body" | jq ".$field // \"__MISSING__\"" -r)
  if [ "$val" = "__MISSING__" ]; then
    green "  PASS: $desc (.$field not in response)"
    PASS=$((PASS + 1))
  else
    red "  FAIL: $desc — .$field should not be in response but found: $val"
    FAIL=$((FAIL + 1))
  fi
}

assert_json_present() {
  local desc="$1" body="$2" field="$3"
  local val
  val=$(echo "$body" | jq ".$field // \"__MISSING__\"" -r)
  if [ "$val" != "__MISSING__" ] && [ "$val" != "null" ]; then
    green "  PASS: $desc (.$field present)"
    PASS=$((PASS + 1))
  else
    red "  FAIL: $desc — .$field should be in response but was missing"
    FAIL=$((FAIL + 1))
  fi
}

# Helper: POST and capture status + body
post() {
  local url="$1" data="$2"
  curl -s -w "\n%{http_code}" -X POST "$url" -H 'Content-Type: application/json' -d "$data"
}

auth_post() {
  local url="$1" data="$2"
  curl -s -w "\n%{http_code}" -X POST "$url" -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" -d "$data"
}

get() {
  local url="$1"
  curl -s -w "\n%{http_code}" "$url"
}

auth_get() {
  local url="$1"
  curl -s -w "\n%{http_code}" -H "Authorization: Bearer $TOKEN" "$url"
}

auth_patch() {
  local url="$1" data="$2"
  curl -s -w "\n%{http_code}" -X PATCH "$url" -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" -d "$data"
}

split_response() {
  # Last line is status code, everything before is body
  local raw="$1"
  BODY=$(echo "$raw" | sed '$d')
  STATUS=$(echo "$raw" | tail -1)
}

bold "=== JanusPlatform API Smoke Tests ==="
echo "Target: $BASE"
echo ""

# -------------------------------------------------------
bold "--- 1. Auth Flow ---"

# Register tenant (public)
split_response "$(post "$BASE/tenants" '{"name":"SmokeTestCo"}')"
assert_status "POST /tenants → 201" 201 "$STATUS"
assert_json_field "tenant has name" "$BODY" ".name" "SmokeTestCo"
assert_json_present "tenant returns apiKey" "$BODY" "apiKey"
assert_json_missing "tenant response hides natsAccountSeed" "$BODY" "natsAccountSeed"
assert_json_missing "tenant response hides natsAccountJwt" "$BODY" "natsAccountJwt"
assert_json_missing "tenant response hides natsUserSeed" "$BODY" "natsUserSeed"
assert_json_missing "tenant response hides natsUserJwt" "$BODY" "natsUserJwt"
TENANT_ID=$(echo "$BODY" | jq -r '.id')
API_KEY=$(echo "$BODY" | jq -r '.apiKey')

# Exchange API key for JWT
split_response "$(post "$BASE/auth/token" "{\"apiKey\":\"$API_KEY\"}")"
assert_status "POST /auth/token → 201" 201 "$STATUS"
assert_json_present "token response has accessToken" "$BODY" "accessToken"
assert_json_field "token response has expiresIn" "$BODY" ".expiresIn" "3600"
TOKEN=$(echo "$BODY" | jq -r '.accessToken')

# Invalid API key
split_response "$(post "$BASE/auth/token" '{"apiKey":"jnp_invalid_key_here_1234567890"}')"
assert_status "POST /auth/token with bad key → 401" 401 "$STATUS"

# Unauthenticated request
split_response "$(get "$BASE/tenant")"
assert_status "GET /tenant without token → 401" 401 "$STATUS"

# -------------------------------------------------------
bold "--- 2. Tenant Self-Service ---"

split_response "$(auth_get "$BASE/tenant")"
assert_status "GET /tenant → 200" 200 "$STATUS"
assert_json_field "tenant info has name" "$BODY" ".name" "SmokeTestCo"
assert_json_missing "tenant info hides apiKeyHash" "$BODY" "apiKeyHash"
assert_json_missing "tenant info hides natsAccountSeed" "$BODY" "natsAccountSeed"

# -------------------------------------------------------
bold "--- 3. Validation ---"

split_response "$(post "$BASE/tenants" '{"name":""}')"
assert_status "POST /tenants with empty name → 400" 400 "$STATUS"

split_response "$(post "$BASE/tenants" '{"name":"Test","unknown":"field"}')"
assert_status "POST /tenants with unknown field → 400" 400 "$STATUS"

split_response "$(post "$BASE/tenants" '{}')"
assert_status "POST /tenants with missing name → 400" 400 "$STATUS"

# -------------------------------------------------------
bold "--- 4. Application CRUD ---"

split_response "$(auth_post "$BASE/applications" '{"name":"TestApp"}')"
assert_status "POST applications → 201" 201 "$STATUS"
assert_json_field "app has name" "$BODY" ".name" "TestApp"
assert_json_field "app belongs to tenant" "$BODY" ".tenantId" "$TENANT_ID"
APP_ID=$(echo "$BODY" | jq -r '.id')

# Wait for operator to provision tenant streams (KV bucket + application stream)
echo "  ... waiting 10s for operator to provision streams"
sleep 10

split_response "$(auth_get "$BASE/applications")"
assert_status "GET applications → 200" 200 "$STATUS"

split_response "$(auth_get "$BASE/applications/$APP_ID")"
assert_status "GET application by id → 200" 200 "$STATUS"

# -------------------------------------------------------
bold "--- 5. Environment CRUD ---"

split_response "$(auth_post "$BASE/applications/$APP_ID/environments" '{"name":"production"}')"
assert_status "POST environment → 201" 201 "$STATUS"
assert_json_field "env has name" "$BODY" ".name" "production"
assert_json_missing "env response hides natsUserSeed" "$BODY" "natsUserSeed"
assert_json_missing "env response hides natsUserJwt" "$BODY" "natsUserJwt"
ENV_ID=$(echo "$BODY" | jq -r '.id')

split_response "$(auth_get "$BASE/applications/$APP_ID/environments")"
assert_status "GET environments → 200" 200 "$STATUS"

split_response "$(auth_get "$BASE/applications/$APP_ID/environments/$ENV_ID")"
assert_status "GET environment by id → 200" 200 "$STATUS"

# Duplicate name → 409
split_response "$(auth_post "$BASE/applications/$APP_ID/environments" '{"name":"production"}')"
assert_status "POST duplicate environment → 409" 409 "$STATUS"

# Ownership: wrong app
split_response "$(auth_get "$BASE/applications/00000000-0000-0000-0000-000000000000/environments/$ENV_ID")"
assert_status "GET env with wrong app → 404" 404 "$STATUS"

# -------------------------------------------------------
bold "--- 6. Flag Meta CRUD ---"

split_response "$(auth_post "$BASE/applications/$APP_ID/flags" '{"key":"dark-mode","type":"BOOLEAN","description":"Toggle dark mode"}')"
assert_status "POST flag → 201" 201 "$STATUS"
assert_json_field "flag has key" "$BODY" ".key" "dark-mode"
assert_json_field "flag has type" "$BODY" ".type" "BOOLEAN"
FLAG_ID=$(echo "$BODY" | jq -r '.id')

split_response "$(auth_get "$BASE/applications/$APP_ID/flags")"
assert_status "GET flags → 200" 200 "$STATUS"

split_response "$(auth_get "$BASE/applications/$APP_ID/flags/$FLAG_ID")"
assert_status "GET flag by id → 200" 200 "$STATUS"

# Duplicate key → 409
split_response "$(auth_post "$BASE/applications/$APP_ID/flags" '{"key":"dark-mode","type":"STRING"}')"
assert_status "POST duplicate flag key → 409" 409 "$STATUS"

# Validation: non-kebab-case key
split_response "$(auth_post "$BASE/applications/$APP_ID/flags" '{"key":"not kebab","type":"BOOLEAN"}')"
assert_status "POST flag with bad key → 400" 400 "$STATUS"

# Validation: invalid type
split_response "$(auth_post "$BASE/applications/$APP_ID/flags" '{"key":"valid-key","type":"INVALID"}')"
assert_status "POST flag with bad type → 400" 400 "$STATUS"

# -------------------------------------------------------
bold "--- 7. Flag State CRUD ---"

FS_PAYLOAD=$(printf '{"flagMetaId":"%s","value":"false","enabled":false}' "$FLAG_ID")
split_response "$(auth_post "$BASE/applications/$APP_ID/environments/$ENV_ID/flag-states" "$FS_PAYLOAD")"
assert_status "POST flag state → 201" 201 "$STATUS"
assert_json_field "flag state has value" "$BODY" ".value" "false"
assert_json_field "flag state has enabled" "$BODY" ".enabled" "false"
FS_ID=$(echo "$BODY" | jq -r '.id')

split_response "$(auth_get "$BASE/applications/$APP_ID/environments/$ENV_ID/flag-states")"
assert_status "GET flag states → 200" 200 "$STATUS"

split_response "$(auth_get "$BASE/applications/$APP_ID/environments/$ENV_ID/flag-states/$FS_ID")"
assert_status "GET flag state by id → 200" 200 "$STATUS"

# PATCH: update enabled
split_response "$(auth_patch "$BASE/applications/$APP_ID/environments/$ENV_ID/flag-states/$FS_ID" '{"enabled":true}')"
assert_status "PATCH flag state enabled → 200" 200 "$STATUS"
assert_json_field "flag state enabled updated" "$BODY" ".enabled" "true"

# PATCH: update value
split_response "$(auth_patch "$BASE/applications/$APP_ID/environments/$ENV_ID/flag-states/$FS_ID" '{"value":"true"}')"
assert_status "PATCH flag state value → 200" 200 "$STATUS"
assert_json_field "flag state value updated" "$BODY" ".value" "true"

# PATCH: empty body → 400
split_response "$(auth_patch "$BASE/applications/$APP_ID/environments/$ENV_ID/flag-states/$FS_ID" '{}')"
assert_status "PATCH flag state empty body → 400" 400 "$STATUS"

# Validation: flagMetaId must be UUID
split_response "$(auth_post "$BASE/applications/$APP_ID/environments/$ENV_ID/flag-states" '{"flagMetaId":"not-a-uuid","value":"x"}')"
assert_status "POST flag state with bad UUID → 400" 400 "$STATUS"

# -------------------------------------------------------
bold "--- 8. Key Regeneration ---"

split_response "$(auth_post "$BASE/tenant/regenerate-key" '{}')"
assert_status "POST /tenant/regenerate-key → 201" 201 "$STATUS"
assert_json_present "regenerate returns apiKey" "$BODY" "apiKey"
NEW_API_KEY=$(echo "$BODY" | jq -r '.apiKey')

# Old key should no longer work
split_response "$(post "$BASE/auth/token" "{\"apiKey\":\"$API_KEY\"}")"
assert_status "Old API key → 401" 401 "$STATUS"

# New key should work
split_response "$(post "$BASE/auth/token" "{\"apiKey\":\"$NEW_API_KEY\"}")"
assert_status "New API key → 201" 201 "$STATUS"

# -------------------------------------------------------
echo ""
bold "=== Results: $PASS passed, $FAIL failed ==="

if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
