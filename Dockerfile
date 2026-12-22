# Captioner, the caption editor that ships with Cutline Studio, as a web app: http://localhost:5180
# (The timeline editor itself is a desktop app and does not run in a container.)
FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm ci --ignore-scripts \
  && node node_modules/ffmpeg-static/install.js \
  && npm run build -w @captioner/web \
  && npm prune --omit=dev --ignore-scripts \
  && rm -rf node_modules/ffprobe-static/bin/darwin node_modules/ffprobe-static/bin/win32

# Python for speech recognition, with Node copied in beside it
FROM python:3.12-slim-bookworm
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY services/transcribe/requirements.txt services/transcribe/
RUN pip install --no-cache-dir -r services/transcribe/requirements.txt
COPY services services
COPY --from=build /app /app
RUN useradd --create-home captioner && mkdir -p /data && chown captioner /data
USER captioner
# projects and downloaded speech models live in /data; the speech model is fetched the first time you transcribe
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5180 CAPTIONER_DATA_DIR=/data/projects HF_HOME=/data/models CAPTIONER_PAIRINGS_FILE=/data/pairings.json CAPTIONER_PYTHON=/usr/local/bin/python3
VOLUME /data
EXPOSE 5180
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD node -e "fetch('http://127.0.0.1:5180/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "packages/captioner-node/bin/captioner.mjs", "serve"]
