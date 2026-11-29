# Local Jenkins for DevGuide AI: the Jenkins LTS controller plus Node 22,
# so pipeline steps can run npm directly on the built-in node.
FROM node:22-bookworm-slim AS node

FROM jenkins/jenkins:2.580.3-lts-jdk21

USER root

# Node 22 + npm/npx copied from the official Node image (same version CI uses).
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 # The local checkout is mounted at /repo and owned by another user.
 && git config --system --add safe.directory '*'

USER jenkins

COPY --chown=jenkins:jenkins plugins.txt /usr/share/jenkins/ref/plugins.txt
RUN jenkins-plugin-cli --plugin-file /usr/share/jenkins/ref/plugins.txt
