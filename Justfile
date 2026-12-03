set shell := ["bash", "-euo", "pipefail", "-c"]

default:
    @just --list

test:
    bun test

typecheck:
    bun run typecheck

demo:
    bun run demo
