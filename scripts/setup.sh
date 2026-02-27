#!/bin/bash
# =============================================================================
# Flash Risk Engine — Setup Script
# Downloads the canonical IDL from the official Flash Trade SDK repository.
#
# Source: https://github.com/flash-trade/flash-trade-sdk
# File:   SDK/src/idl/perpetuals.json
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
IDL_DIR="$PROJECT_DIR/src/idl"

IDL_URL="https://raw.githubusercontent.com/flash-trade/flash-trade-sdk/main/SDK/src/idl/perpetuals.json"
IDL_FILE="$IDL_DIR/perpetuals.json"

mkdir -p "$IDL_DIR"

echo "Downloading Flash Trade perpetuals IDL..."
curl -fSL "$IDL_URL" -o "$IDL_FILE"

# Verify the downloaded file contains the expected program address
if grep -q "FLASH6Lo6h3iasJKWDs2F8TkW2UKf3s15C8PMGuVfgBn" "$IDL_FILE"; then
  echo "IDL verified: program address matches FLASH6Lo6h3iasJKWDs2F8TkW2UKf3s15C8PMGuVfgBn"
else
  echo "WARNING: IDL does not contain the expected program address!"
  exit 1
fi

VERSION=$(grep -o '"version": "[^"]*"' "$IDL_FILE" | head -1 | cut -d'"' -f4)
echo "IDL version: $VERSION"

echo ""
echo "Setup complete. Now run:"
echo "  cd $PROJECT_DIR && npm install && npm start"
