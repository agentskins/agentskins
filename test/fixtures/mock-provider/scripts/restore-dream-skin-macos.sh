#!/bin/sh
set -eu
provider_root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
printf '%s\n' "$*" > "$provider_root/restore.log"
