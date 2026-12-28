#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

RUBY_FORMULA="ruby@3.4"
RUBY_BIN="${HOMEBREW_PREFIX:-/opt/homebrew}/opt/$RUBY_FORMULA/bin"
export PATH="$RUBY_BIN:$PATH"
export BUNDLE_PATH="${BUNDLE_PATH:-$HOME/.cache/voicetest-site-bundle}"

case "${1:-}" in
  install)
    [ -x "$RUBY_BIN/ruby" ] || brew install "$RUBY_FORMULA"
    bundle check >/dev/null 2>&1 || bundle install
    ;;
  serve)
    shift
    exec bundle exec jekyll serve --port "${PORT:-4111}" "$@"
    ;;
  *)
    echo "usage: $0 {install|serve [jekyll serve args]}" >&2
    exit 2
    ;;
esac
