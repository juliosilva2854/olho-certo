#!/bin/sh
# Painel interativo do Olho Certo (Linux/macOS): status, logs e
# comandos numa tela so. No Windows, use olho-certo.bat.
exec node "$(dirname "$0")/scripts/painel.mjs" "$@"
