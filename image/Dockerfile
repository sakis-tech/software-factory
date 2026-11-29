# Job-Image: Jeder Factory-Job läuft in einem eigenen Container aus diesem Image.
# Enthält Claude Code, GitHub CLI, git, Node und einen Chromium für Screenshots/E2E-Tests.
FROM mcr.microsoft.com/playwright:v1.65.0-noble

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends git jq curl ca-certificates gnupg \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli.gpg \
 && chmod go+r /etc/apt/keyrings/githubcli.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update -qq && apt-get install -y -qq gh \
 && rm -rf /var/lib/apt/lists/*

# Playwright als globales Paket (Browser sind im Basis-Image schon vorhanden)
RUN npm install -g playwright@1.65.0 && npm cache clean --force
ENV NODE_PATH=/usr/lib/node_modules
# Warteschlange für Browser-Tests: greift bei jedem `playwright test`, alle anderen Node-Programme merken nichts davon
ENV NODE_OPTIONS=--require=/factory/e2e-queue.cjs

# Factory-Werkzeuge, Playbook und Workflow
COPY image/bin/ /usr/local/bin/
COPY image/entrypoint.sh /factory/entrypoint.sh
COPY image/preview.sh /factory/preview.sh
COPY image/improve.sh /factory/improve.sh
COPY image/e2e-queue.cjs /factory/e2e-queue.cjs
COPY image/step.sh /factory/step.sh
COPY playbooks/factory.md /factory/playbook.md
COPY playbooks/improve.md /factory/improve.md
COPY workflows/ /factory/workflows/
RUN chmod +x /usr/local/bin/factory-* /factory/entrypoint.sh /factory/preview.sh /factory/improve.sh /factory/step.sh

# Claude Code als normaler Nutzer installieren (offizieller Installer)
USER pwuser
ENV HOME=/home/pwuser
RUN curl -fsSL https://claude.ai/install.sh | bash
# Python-Projekte: uv (verwaltet Python-Versionen und Pakete selbst)
RUN curl -LsSf https://astral.sh/uv/install.sh | sh
ENV PATH=/home/pwuser/.local/bin:$PATH
# Matt Pococks Skills (github.com/mattpocock/skills, MIT-Lizenz), fester Stand für reproduzierbare Läufe.
# Aktualisieren: Commit-Hash ändern und das Image neu bauen (factory-rollout).
ARG MATT_SKILLS_REF=d65391149dbb5fe76478e76fa8d5122b2aa5a70e
RUN git clone -q https://github.com/mattpocock/skills /tmp/mps \
 && git -C /tmp/mps checkout -q "$MATT_SKILLS_REF" \
 && mkdir -p /home/pwuser/.claude/skills \
 && for d in /tmp/mps/skills/engineering/*/ /tmp/mps/skills/productivity/*/ /tmp/mps/skills/misc/*/; do cp -r "$d" /home/pwuser/.claude/skills/; done \
 && cp /tmp/mps/LICENSE /home/pwuser/.claude/skills/LICENSE-mattpocock-skills \
 && rm -rf /tmp/mps

WORKDIR /work
ENTRYPOINT ["/factory/entrypoint.sh"]
