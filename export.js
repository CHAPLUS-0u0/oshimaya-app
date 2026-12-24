// =============================================
// 診断カードの保存（PDF／画像）と、画面の大きさ合わせ
//
// ブラウザの印刷機能は、用紙や余白の設定・端末によって「はみ出し」が起きる。
// ここでは画面のカードをそのまま写し取り、A4の1枚にぴったり収めて保存する。
// （1カード＝1ページ。どの端末でも同じ仕上がりになる）
// =============================================
(function () {
    // A4（210×297mm）を、横1588ドットで作る（794pxのカードの2倍）
    const SHEET_W = 1588;
    const SHEET_H = 2246;
    // PDF上の用紙の大きさ（ポイント）
    const PT_W = 595.28;
    const PT_H = 841.89;
    const CARD_W = 794;
    const CARD_H = 1123;

    // 画面が狭い時は、カード全体が横に収まるように縮めて表示する
    function fitPreview() {
        const view = document.getElementById('image-gen-view');
        const area = document.querySelector('.preview-area');
        if (!view || !area) return;
        const style = getComputedStyle(area);
        const room = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const zoom = Math.min(0.8, Math.max(0.3, room / CARD_W));
        document.documentElement.style.setProperty('--preview-zoom', zoom.toFixed(3));
    }

    // 丸い枠の中の画像が正方形でない場合、引き伸ばされないように切り抜いておく
    // （画像の写し取りは、CSSの object-fit に対応していないため）
    function cropForCapture(original, copy) {
        const nw = original.naturalWidth, nh = original.naturalHeight;
        const bw = original.offsetWidth, bh = original.offsetHeight;
        if (!nw || !nh || !bw || !bh) return null;
        if (getComputedStyle(original).objectFit !== 'cover') return null;
        const boxRatio = bw / bh;
        if (Math.abs(nw / nh - boxRatio) < 0.02) return null;

        let sw = nw, sh = nw / boxRatio;
        if (sh > nh) { sh = nh; sw = nh * boxRatio; }
        const top = getComputedStyle(original).objectPosition.indexOf('50% 0') === 0;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(sw);
        canvas.height = Math.round(sh);
        canvas.getContext('2d').drawImage(original, (nw - sw) / 2, top ? 0 : (nh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
        copy.src = canvas.toDataURL('image/png');
        return copy.decode().catch(() => { });
    }

    // カード1枚を、A4の形の画像にする
    async function captureSheet(page) {
        const card = await html2canvas(page, {
            scale: 2,
            useCORS: true,
            backgroundColor: '#ffffff',
            windowWidth: 1200, // スマホでも、パソコンと同じ並びで写す
            logging: false,
            onclone: (doc, copy) => {
                const wrapper = copy.closest('.canvas-wrapper');
                if (wrapper) wrapper.style.zoom = '1';
                copy.style.margin = '0';
                copy.style.width = CARD_W + 'px';
                copy.style.borderRadius = '0';
                copy.style.boxShadow = 'none';

                // 中身が短いカード（Mini）は、背景をA4いっぱいに広げて中身を上下の中央に置く
                if (page.offsetHeight < CARD_H) {
                    copy.style.minHeight = CARD_H + 'px';
                    copy.style.display = 'flex';
                    copy.style.flexDirection = 'column';
                    copy.style.justifyContent = 'center';
                }

                // グラデーション文字は写し取れず「色の箱」になるので、単色の文字にする
                const sources = page.querySelectorAll('*');
                copy.querySelectorAll('*').forEach((el, i) => {
                    if (!sources[i]) return;
                    const style = getComputedStyle(sources[i]);
                    if ((style.webkitBackgroundClip || style.backgroundClip) !== 'text') return;
                    el.style.background = 'none';
                    el.style.color = '#a21caf';
                    el.style.webkitTextFillColor = '#a21caf';
                });

                const originals = page.querySelectorAll('img');
                const waits = [];
                copy.querySelectorAll('img').forEach((img, i) => {
                    const wait = originals[i] && cropForCapture(originals[i], img);
                    if (wait) waits.push(wait);
                });
                return Promise.all(waits);
            }
        });

        const sheet = document.createElement('canvas');
        sheet.width = SHEET_W;
        sheet.height = SHEET_H;
        const ctx = sheet.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, SHEET_W, SHEET_H);

        // 中身が長くてA4より縦長になった時は、切らずに全体を縮めて収める
        const fit = Math.min(SHEET_W / card.width, SHEET_H / card.height);
        const w = Math.round(card.width * fit);
        const h = Math.round(card.height * fit);
        ctx.drawImage(card, Math.round((SHEET_W - w) / 2), Math.round((SHEET_H - h) / 2), w, h);
        return sheet;
    }

    function toJpegBytes(canvas) {
        const binary = atob(canvas.toDataURL('image/jpeg', 0.92).split(',')[1]);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
    }

    // JPEG画像を1ページに1枚ずつ並べたPDFを組み立てる
    function makePdf(sheets) {
        const encoder = new TextEncoder();
        const parts = [];
        const offsets = [];
        let length = 0;
        const push = (data) => {
            const bytes = typeof data === 'string' ? encoder.encode(data) : data;
            parts.push(bytes);
            length += bytes.length;
        };
        const object = (number, head, stream) => {
            offsets[number] = length;
            push(number + ' 0 obj\n' + head + '\n');
            if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
            push('endobj\n');
        };

        push('%PDF-1.4\n');
        const kids = sheets.map((_, i) => (3 + i * 3) + ' 0 R').join(' ');
        object(1, '<< /Type /Catalog /Pages 2 0 R >>');
        object(2, '<< /Type /Pages /Kids [' + kids + '] /Count ' + sheets.length + ' >>');
        sheets.forEach((canvas, i) => {
            const page = 3 + i * 3, content = page + 1, image = page + 2;
            const draw = encoder.encode('q ' + PT_W + ' 0 0 ' + PT_H + ' 0 0 cm /Im0 Do Q');
            const jpeg = toJpegBytes(canvas);
            object(page, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PT_W + ' ' + PT_H + '] /Resources << /XObject << /Im0 ' + image + ' 0 R >> >> /Contents ' + content + ' 0 R >>');
            object(content, '<< /Length ' + draw.length + ' >>', draw);
            object(image, '<< /Type /XObject /Subtype /Image /Width ' + canvas.width + ' /Height ' + canvas.height + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.length + ' >>', jpeg);
        });

        const count = 3 + sheets.length * 3;
        const xref = length;
        push('xref\n0 ' + count + '\n0000000000 65535 f \n');
        for (let n = 1; n < count; n++) push(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
        push('trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
        return new Blob(parts, { type: 'application/pdf' });
    }

    function baseName() {
        const name = (document.getElementById('user-name').value || 'お客様').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 30);
        const plan = { mini: 'Mini', low: 'Starter', mid: 'Feeling', high: 'Soul' }[document.getElementById('plan-type').value] || '';
        return '推しマヤ_' + name + '_' + plan;
    }

    // type: 'pdf' または 'image'。保存するファイルの一覧を返す
    async function build(type) {
        const pages = Array.from(document.querySelectorAll('.plan-page.print-active'));
        if (!pages.length) throw new Error('先に「診断＆カード生成」を押してください');
        if (document.fonts && document.fonts.ready) await document.fonts.ready;

        const sheets = [];
        for (const page of pages) sheets.push(await captureSheet(page));

        if (type === 'pdf') return [new File([makePdf(sheets)], baseName() + '.pdf', { type: 'application/pdf' })];
        return sheets.map((canvas, i) => {
            const suffix = sheets.length > 1 ? '_' + (i + 1) : '';
            return new File([toJpegBytes(canvas)], baseName() + suffix + '.jpg', { type: 'image/jpeg' });
        });
    }

    function download(file) {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // スマホは「共有」画面（写真に保存・LINEで送る）を出し、パソコンはダウンロードする
    async function deliver(files) {
        const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
        if (touch && navigator.canShare && navigator.canShare({ files })) {
            try {
                await navigator.share({ files });
                return '保存しました';
            } catch (err) {
                if (err.name === 'AbortError') return '';
            }
        }
        files.forEach(download);
        return '「ダウンロード」フォルダに保存しました';
    }

    async function save(type, button) {
        const status = document.getElementById('save-status');
        const buttons = document.querySelectorAll('#save-pdf-btn, #save-img-btn');
        buttons.forEach(b => { b.disabled = true; });
        status.style.color = '#6b7280';
        status.textContent = '作っています…（10秒ほど待ってね）';
        try {
            status.textContent = await deliver(await build(type));
        } catch (err) {
            console.error('保存に失敗:', err);
            status.style.color = '#b91c1c';
            status.textContent = '保存できませんでした：' + err.message;
        } finally {
            buttons.forEach(b => { b.disabled = false; });
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const pdf = document.getElementById('save-pdf-btn');
        const image = document.getElementById('save-img-btn');
        if (pdf) pdf.addEventListener('click', () => save('pdf', pdf));
        if (image) image.addEventListener('click', () => save('image', image));
        fitPreview();
        window.addEventListener('resize', fitPreview);
    });

    window.oshiExport = { build };
})();
