#!/bin/sh

tmp=$(mktemp -d) || exit 1
trap 'rm -f -- "$tmp/all" "$tmp/skip" "$tmp/selected"; rmdir -- "$tmp"' 0
trap 'exit 1' HUP INT TERM

# Tracked and untracked Markdown, minus Git-ignored and deleted files.
set -- ':(top,glob)*.md' ':(top,glob)docs/**/*.md'
git ls-files --cached --others --exclude-standard -z -- "$@" | LC_ALL=C sort -z -u > "$tmp/all" || exit 1
{
  git ls-files --cached --ignored --exclude-standard -z -- "$@" || exit 1
  git ls-files --deleted -z -- "$@" || exit 1
} | LC_ALL=C sort -z -u > "$tmp/skip" || exit 1
LC_ALL=C comm -z -23 "$tmp/all" "$tmp/skip" > "$tmp/selected" || exit 1

# One awk process counts every file: count bytes other than UTF-8 continuation bytes.
LC_ALL=C xargs -0 awk -v BINMODE=3 -v limit=8000 '
  function report() {
    if (path != "" && count > limit) {
      printf "%s has %.0f characters (limit %d). Split this file.\n", path, count, limit > "/dev/stderr"
      failed = 1
    }
  }
  BEGIN { RS = "[\200-\277]+" }
  FILENAME != path { report(); path = FILENAME; count = 0 }
  { count += length($0) }
  END { report(); exit failed }
' < "$tmp/selected" || exit 1
