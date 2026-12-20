#!/usr/bin/env bash
# Premium video montaj uchun bepul vositalarni serverga o'rnatadi (bir marta, root sifatida):
#   sudo bash /opt/airoconcept/deploy/install-video-tools.sh
#
# Nimalar o'rnatiladi (hammasi bepul, ochiq litsenziyali):
#   ffmpeg (+ vidstab, libass)       — montaj, barqarorlashtirish, subtitr
#   Montserrat / DejaVu / DM Serif   — premium yozuvlar va hikoya subtitri
#   Python venv: PySceneDetect, librosa, faster-whisper, DeepFilterNet, edge-tts
#   HyperFrames (+ GSAP, headless Chrome) — animatsiyali intro/outro
# Hammasi /var/lib/airoconcept ichiga qo'yiladi (xizmat faqat shu papkaga yoza oladi).
# Qaysidir qism o'rnatilmasa — bot o'sha qadamni o'tkazib yuboradi, video baribir chiqadi.
set -euo pipefail

BASE=/var/lib/airoconcept
VENV="$BASE/venv"
CACHE="$BASE/cache"
TOOLS="$BASE/tools"
SVC_USER=airoconcept
NODE_BIN=/opt/aipixel-node/bin
WHISPER_MODEL="${VIDEO_WHISPER_MODEL:-small}"

[[ $EUID -eq 0 ]] || { echo "root sifatida ishga tushiring: sudo bash $0" >&2; exit 1; }

echo "==> 1/5 Tizim paketlari (ffmpeg, shriftlar, python)"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ffmpeg fonts-dejavu-core fonts-montserrat \
  python3 python3-venv python3-pip libsndfile1 \
  libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libxkbcommon0 libxcomposite1 libxdamage1 \
  libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2t64 2>/dev/null \
  || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ffmpeg fonts-dejavu-core fonts-montserrat \
  python3 python3-venv python3-pip libsndfile1 \
  libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libxkbcommon0 libxcomposite1 libxdamage1 \
  libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2

ffmpeg -hide_banner -filters 2>/dev/null | grep -q vidstabdetect && echo "    vidstab: bor" || echo "    vidstab: YO'Q (barqarorlashtirish o'tkazib yuboriladi)"
ffmpeg -hide_banner -filters 2>/dev/null | grep -qE '^ ... ass ' && echo "    libass: bor" || echo "    libass: YO'Q (karaoke subtitr o'rniga oddiy yozuv)"

# Hikoya Reels subtitri uchun serif shrift (DM Serif Display, SIL OFL — bepul)
SERIF_DIR=/usr/share/fonts/truetype/dmserif
if [[ ! -s "$SERIF_DIR/DMSerifDisplay-Regular.ttf" ]]; then
  mkdir -p "$SERIF_DIR"
  curl -fsSL -o "$SERIF_DIR/DMSerifDisplay-Regular.ttf" "https://github.com/google/fonts/raw/main/ofl/dmserifdisplay/DMSerifDisplay-Regular.ttf" \
    && fc-cache -f >/dev/null 2>&1 && echo "    DM Serif Display: o'rnatildi" \
    || echo "    DM Serif Display yuklanmadi — DejaVu Serif ishlatiladi"
fi

mkdir -p "$BASE" "$CACHE/home" "$TOOLS" "$BASE/music" "$BASE/video"
chown -R "$SVC_USER:$SVC_USER" "$BASE"

as_svc() { sudo -u "$SVC_USER" env HOME="$CACHE/home" XDG_CACHE_HOME="$CACHE" HF_HOME="$CACHE/hf" \
  NUMBA_CACHE_DIR="$CACHE/numba" MPLCONFIGDIR="$CACHE/mpl" PATH="$NODE_BIN:$VENV/bin:/usr/bin:/bin" "$@"; }

echo "==> 2/5 Python kutubxonalari ($VENV) — bir necha daqiqa"
[[ -x "$VENV/bin/python" ]] || as_svc python3 -m venv "$VENV"
as_svc "$VENV/bin/pip" install -q --upgrade pip wheel
# PyTorch — faqat CPU versiyasi (GPU versiyasi bir necha GB)
as_svc "$VENV/bin/pip" install -q torch torchaudio --index-url https://download.pytorch.org/whl/cpu
as_svc "$VENV/bin/pip" install -q "scenedetect[opencv-headless]" librosa faster-whisper deepfilternet edge-tts

echo "==> 3/5 Modellarni oldindan yuklash (whisper: $WHISPER_MODEL, DeepFilterNet)"
as_svc "$VENV/bin/python" -c "from faster_whisper import WhisperModel; WhisperModel('$WHISPER_MODEL', device='cpu', compute_type='int8')" \
  || echo "    whisper modeli yuklanmadi — birinchi ishlatilganda yuklanadi"
as_svc "$VENV/bin/python" -c "from df.enhance import init_df; init_df()" \
  || echo "    DeepFilterNet modeli yuklanmadi — oddiy shovqin filtri ishlatiladi"

echo "==> 4/5 HyperFrames (animatsiyali intro/outro)"
NODE_VER=$("$NODE_BIN/node" -p 'process.versions.node' 2>/dev/null || echo 0)
if "$NODE_BIN/node" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=19)?0:1)' 2>/dev/null; then
  cd "$TOOLS"
  [[ -f package.json ]] || as_svc "$NODE_BIN/npm" init -y >/dev/null
  as_svc "$NODE_BIN/npm" install --no-audit --no-fund --silent hyperframes gsap
  as_svc "$TOOLS/node_modules/.bin/hyperframes" browser ensure || echo "    Chrome yuklanmadi — intro/outro oddiy usulda chiziladi"
else
  echo "    Node $NODE_VER — HyperFrames uchun Node 22.19+ kerak. O'tkazib yuborildi (intro/outro ffmpeg bilan chiziladi)."
fi

echo "==> 5/5 Tekshiruv"
as_svc "$VENV/bin/python" /opt/airoconcept/backend/tools/video/helper.py check || true
chown -R "$SVC_USER:$SVC_USER" "$BASE"
echo
echo "Tayyor. Bot qayta ishga tushirilmoqda…"
systemctl restart airoconcept.service || true
systemctl is-enabled --quiet airoconcept-bot.service 2>/dev/null && systemctl restart airoconcept-bot.service || true
echo "Admin panel → AI agent → Sozlamalar → «Video vositalari» kartochkasida holatni ko'ring."
