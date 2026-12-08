# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Image for the UU API assessment: Node 24, PostgreSQL 18 and the conformance suite, for linux/amd64 and
# linux/arm64. Do not build it by hand. `scripts/uu-api-container.sh` builds it from `git archive HEAD`
# (committed files only, repository root as the context), prepares the UU API checkout, and runs the
# assessment with the network off. See docs/targets/uu-api.md → Run in a container.
#
#   git archive HEAD | docker build -f packages/conformance-suite/Dockerfile \
#     --build-arg SUITE_COMMIT=$(git rev-parse HEAD) -t pdpp-conformance-uu:local -

FROM node:24.22.1-bookworm AS node

FROM postgres:18

# git and curl: the UU API checkout is cloned and probed inside. ca-certificates: dependency installs.
# libnss-wrapper: initdb refuses a user id that has no passwd entry, and the container runs as the caller's id.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git curl ca-certificates libnss-wrapper \
 && ln -s "$(dpkg -L libnss-wrapper | grep 'libnss_wrapper\.so$' | head -1)" /usr/local/lib/libnss_wrapper.so \
 && rm -rf /var/lib/apt/lists/*

# Node 24.22.1, the runtime the reference run used, from the official image (same on both architectures).
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack \
 && ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

ARG SUITE_COMMIT
RUN test -n "$SUITE_COMMIT" || { echo "Build with --build-arg SUITE_COMMIT=<40-hex commit>" >&2; exit 1; }
ENV UU_SUITE_COMMIT=$SUITE_COMMIT \
    UU_SANDBOX_MODE=container \
    COREPACK_HOME=/opt/corepack \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NEXT_TELEMETRY_DISABLED=1

# The suite and its dependencies are installed once, here, so the assessment itself needs no network.
WORKDIR /opt/pdpp
COPY . .
# The image has no .git: the suite reads its revision from this file (src/suite-revision.ts).
RUN printf '%s\n' "$SUITE_COMMIT" > packages/conformance-suite/.suite-revision \
 && corepack enable \
 && corepack install \
 && pnpm install --frozen-lockfile --filter @pdpp/conformance-suite... \
 && chmod -R a+rX /opt/pdpp /opt/corepack

# /work holds the prepared UU API copy (a volume the wrapper creates); it must be writable by any user id.
RUN mkdir -p /work /out /diag && chmod 1777 /work /out /diag
ENV HOME=/work/home
WORKDIR /opt/pdpp/packages/conformance-suite
ENTRYPOINT ["bash", "/opt/pdpp/packages/conformance-suite/scripts/uu-api-container-entry.sh"]
