# Tính năng nghe bài báo (AUDIO)

Tài liệu này giao việc cho Claude Code. Đọc hết trước khi sửa code.

## 1. Mục tiêu

Web là trang đọc báo song ngữ Anh–Việt để học tiếng Anh, deploy trên Vercel. Cần thêm:

- Người đọc nghe được toàn bộ phần tiếng Anh của bài.
- Chỉnh được tốc độ: 0.5, 0.75, 1, 1.25, 1.5.
- Câu đang đọc được tô sáng; bấm nút nghe ở một câu thì phát đúng câu đó.
- Về sau dùng lại cùng file audio cho phần chép chính tả và nhại giọng.

Chi phí mục tiêu là 0 đồng ở quy mô nhỏ.

### Không làm

- Không chạy mô hình TTS trong Vercel Function hoặc trong trình duyệt.
- Không tạo audio lúc người đọc bấm nghe.
- Không đọc phần tiếng Việt.
- Không tạo file riêng cho từng tốc độ.

## 2. Những gì đã biết về hệ thống

Thông tin dưới đây lấy từ sơ đồ quy trình, không phải từ code. **Nếu code khác, tin vào code và báo lại.**

- Trạng thái bài: `DRAFT`, `PUBLISHED`, `ARCHIVED`. Bài hẹn giờ dùng `scheduledAt`, cron đăng lúc 7:00 sáng.
- Mỗi bài gồm nhiều câu, mỗi câu có tiếng Anh và bản dịch.
- Hàng đợi `/api/ai-jobs` có các loại việc `ARTICLE`, `GLOSSARY`, `LEXEME`, `LESSON`. Một AI tên Muse nhận việc khoảng 30 phút một lần.
- `GLOSSARY` và `LESSON` được làm cho bài `PUBLISHED`, và làm lại khi câu thay đổi.
- Trang sửa bài trong khu quản trị có khung "Dữ liệu học" để gửi việc thủ công.

Chưa biết: framework, ORM, database, cách xác thực của hàng đợi, repo công khai hay riêng tư.

## 3. Thiết kế đã chốt

```text
Bài PUBLISHED hoặc câu tiếng Anh thay đổi
  -> tạo việc AUDIO
  -> GitHub Actions nhận việc
  -> Kokoro-82M tạo giọng từng câu, ghép thành 1 MP3 + mốc thời gian
  -> tải MP3 lên Cloudflare R2
  -> báo hoàn thành, lưu URL và mốc thời gian vào database
  -> trang bài viết hiện trình phát
```

| Thành phần | Lựa chọn |
|---|---|
| Mô hình | Kokoro-82M (Apache 2.0), chạy CPU |
| Giọng mặc định | `af_heart` (Anh–Mỹ, `lang_code="a"`) |
| Nơi chạy | GitHub Actions, runner Linux tiêu chuẩn |
| Lưu file | Cloudflare R2 |
| Định dạng | MP3 mono, 64 kbps CBR |

### Quy tắc bắt buộc

1. **Muse không được nhận việc `AUDIO`**, và worker audio chỉ được nhận `AUDIO`. Kiểm tra kỹ truy vấn nhận việc hiện tại.
2. **Dùng hash để biết audio còn đúng hay không.** `contentHash` là SHA-256 của danh sách `[id, câu tiếng Anh]` theo thứ tự, kèm tên giọng và phiên bản script. Chỉ server tính hash rồi gửi cho worker; worker không tự tính lại.
3. Chỉ sửa bản dịch tiếng Việt thì không tạo lại audio.
4. Mỗi bài có tối đa một việc `AUDIO` đang chờ hoặc đang chạy cho cùng một hash.
5. Khi worker báo xong, server so hash với nội dung hiện tại. Nếu khác, trả `409`, không lưu kết quả cũ, và bảo đảm có việc mới cho nội dung mới.
6. Tên file trên R2: `audio/{articleId}/{contentHash}.mp3`. Không ghi đè file cũ bằng nội dung khác.
7. Audio lỗi hoặc chưa có **không được chặn** việc đăng bài hay đọc bài.

## 4. Các giai đoạn

Làm lần lượt. Cuối mỗi giai đoạn: chạy lint, kiểm tra kiểu và test có sẵn, tóm tắt thay đổi, rồi **dừng chờ chủ dự án duyệt**.

### Giai đoạn 0: Khảo sát, chưa sửa code

Tìm và báo lại:

- Framework, ORM, database và trình quản lý gói.
- Schema bảng bài viết, bảng câu, bảng việc AI; cách xác định thứ tự câu.
- Vòng đời của một việc: tạo, nhận, hoàn thành, lỗi, thử lại, việc bị treo; cách xác thực.
- Mọi nơi bài có thể thành `PUBLISHED` (đăng tay, cron, chọn ngay lúc tạo) và mọi nơi câu bị sửa.
- Component trang đọc bài, chép chính tả, nhại giọng. Hiện các phần này có đang dùng giọng nào không?
- Múi giờ thật của cron 7:00.
- Repo công khai hay riêng tư.

Kết thúc bằng danh sách file sẽ sửa và những điểm khác với tài liệu này.

### Giai đoạn 1: Script tạo audio

Tạo `scripts/audio/generate.py` và `scripts/audio/requirements.txt`. Script chạy độc lập, không cần database.

- Đầu vào: file JSON `[{"id": "...", "en": "..."}]`, giọng, thư mục đầu ra.
- Đầu ra: `article.mp3` và `timings.json` dạng `[{"id", "start", "end"}]`, đơn vị giây.

Bản khởi đầu, **chưa được chạy thử**:

```python
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro import KPipeline

SR = 24000
GAP_SECONDS = 0.4


def main():
    p = argparse.ArgumentParser()
    p.add_argument("input")
    p.add_argument("--voice", default="af_heart")
    p.add_argument("--out", default="out")
    args = p.parse_args()

    sentences = json.loads(Path(args.input).read_text(encoding="utf-8"))
    if not sentences:
        raise SystemExit("Không có câu nào")

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    # Chữ đầu của tên giọng là mã ngôn ngữ: a = Anh-Mỹ, b = Anh-Anh
    tts = KPipeline(lang_code=args.voice[0])
    gap = np.zeros(int(SR * GAP_SECONDS), dtype=np.float32)
    chunks, timings, pos = [], [], 0

    for s in sentences:
        parts = [
            np.asarray(audio)
            for _, _, audio in tts(s["en"], voice=args.voice)
            if audio is not None
        ]
        if not parts:
            raise SystemExit(f"Không tạo được audio cho câu {s['id']}")
        audio = np.concatenate(parts)
        timings.append({
            "id": s["id"],
            "start": round(pos / SR, 3),
            "end": round((pos + len(audio)) / SR, 3),
        })
        chunks += [audio, gap]
        pos += len(audio) + len(gap)

    wav = out / "article.wav"
    sf.write(wav, np.concatenate(chunks), SR)
    subprocess.run(
        ["ffmpeg", "-y", "-i", str(wav), "-ac", "1", "-b:a", "64k",
         str(out / "article.mp3")],
        check=True,
    )
    wav.unlink()
    (out / "timings.json").write_text(json.dumps(timings), encoding="utf-8")


if __name__ == "__main__":
    main()
```

Môi trường: Python 3.12, `kokoro>=0.9.2`, `soundfile`, `numpy`, cùng gói hệ thống `ffmpeg` và `espeak-ng`. Khi chạy được, ghim phiên bản cụ thể trong `requirements.txt`.

**Đạt khi:**

- Tạo được audio cho một bài thật, số mốc thời gian bằng số câu và không chồng nhau.
- Độ dài MP3 khớp với mốc cuối, sai lệch dưới 1 giây.
- Báo thời gian chạy và dung lượng file.
- Chủ dự án đã nghe và chọn giữa `af_heart` và `bf_emma`. Chọn câu mẫu có tên riêng, con số, ngày tháng và chữ viết tắt.

### Giai đoạn 2: Database và hàng đợi

Thêm loại việc `AUDIO` và nơi lưu kết quả, theo đúng quy ước sẵn có của dự án. Dữ liệu cần lưu cho mỗi bài:

| Trường | Ý nghĩa |
|---|---|
| `audioUrl` | URL công khai của MP3 |
| `audioTimings` | JSON mốc thời gian |
| `audioDuration` | Tổng số giây |
| `audioVoice` | Tên giọng |
| `audioHash` | `contentHash` của file đang dùng |

Tên trường có thể đổi theo quy ước dự án.

- Tạo việc `AUDIO` ở mọi đường dẫn tới `PUBLISHED` và khi câu tiếng Anh bị thêm, sửa, xóa hoặc đổi thứ tự.
- Ưu tiên dùng lại API hàng đợi hiện có cho việc nhận, hoàn thành và báo lỗi. Payload cho worker gồm `jobId`, `articleId`, `contentHash`, `voice`, `sentences`.
- Endpoint cho worker phải xác thực và kiểm tra dữ liệu: đủ câu, đúng id, `start < end`, URL thuộc đúng domain R2.
- Thêm nút "Tạo audio" vào khung Dữ liệu học, dùng được cả với bản nháp.
- Có lệnh tạo việc cho các bài cũ, giới hạn được số lượng mỗi lần.

**Đạt khi có test cho:** không tạo việc trùng; hash cũ bị từ chối; Muse không nhận được `AUDIO`; sửa bản dịch không tạo việc mới.

### Giai đoạn 3: Worker trên GitHub Actions

Tạo `scripts/audio/worker.py` và `.github/workflows/audio.yml`.

- Worker lặp: nhận một việc, tạo audio, tải lên R2 qua API tương thích S3, báo hoàn thành. Hết việc thì dừng.
- Nạp mô hình một lần cho cả lượt chạy. Tách phần lõi của `generate.py` thành hàm dùng chung.
- Một bài lỗi thì báo lỗi cho bài đó rồi làm tiếp bài khác.
- Khi tải lên R2, đặt `Content-Type: audio/mpeg` và `Cache-Control: public, max-age=31536000, immutable`.
- Giới hạn số bài mỗi lượt và đặt `timeout-minutes`.
- Dùng `concurrency` để không chạy hai lượt cùng lúc.
- Có `workflow_dispatch` để chạy tay, và `schedule` một lần mỗi ngày, sau giờ cron đăng bài. Lịch của GitHub tính theo UTC và có thể chạy trễ.
- Cache pip và mô hình Hugging Face. Cài PyTorch bản CPU để giảm thời gian.
- `permissions: contents: read`. Không chạy workflow này từ `pull_request`.

Repo riêng tư trên gói miễn phí có 2.000 phút mỗi tháng, nên **không chạy mỗi 30 phút**. Báo số phút thực tế của một lượt. Nếu cần có audio ngay sau khi đăng, đề xuất gọi `workflow_dispatch` từ server, nhưng chưa làm khi chưa được duyệt.

**Đạt khi:** chạy tay một lượt với một bài thử, file mở được từ URL công khai và database có đủ dữ liệu.

### Giai đoạn 4: Trình phát

- Dùng một thẻ `<audio preload="none">` cho mỗi trang bài.
- Nút phát/dừng, thanh tua, thời gian, lùi và tới một câu, chọn tốc độ.
- `preservesPitch = true`; đổi tốc độ bằng `playbackRate`. Đặt lại tốc độ sau khi file được nạp.
- Nhớ tốc độ người dùng chọn bằng `localStorage`, có `try/catch`.
- Tô sáng câu theo `audioTimings`. Tự cuộn chỉ khi đang phát, và ngừng tự cuộn nếu người dùng vừa cuộn tay.
- Nghe một câu: tua tới `start`, dừng ở `end`. `timeupdate` không đủ chính xác để dừng, nên dùng `requestAnimationFrame` khi đang phát.
- Bấm vào từ vẫn phải mở bảng tra từ như cũ; dùng nút riêng để nghe câu.
- Không có audio thì ẩn trình phát, trang vẫn chạy bình thường.
- Nếu audio đang có không khớp với nội dung hiện tại, ẩn trình phát cho tới khi có bản mới.
- Dùng được bằng bàn phím, có nhãn cho trình đọc màn hình, hiển thị tốt trên điện thoại.
- Theo đúng phong cách giao diện hiện có, không thêm thư viện trình phát.

**Đạt khi:** đã kiểm tra ở 0.5x, 1x và 1.5x; tô sáng khớp giọng ở đầu, giữa và cuối bài; đã thử trên màn hình điện thoại. Nhắc chủ dự án thử trên iPhone thật với Safari.

### Giai đoạn 5: Chép chính tả và nhại giọng

Chỉ làm khi được yêu cầu. Dùng lại MP3 và mốc thời gian để phát từng câu, có nút nghe lại và chỉnh tốc độ. Phần chép chính tả không được làm lộ nội dung câu trước khi người học trả lời.

## 5. Biến môi trường

| Biến | Nơi đặt | Ghi chú |
|---|---|---|
| `AUDIO_WORKER_SECRET` | Vercel và GitHub Secrets | Bỏ qua nếu hàng đợi đã có cách xác thực phù hợp |
| `APP_URL` | GitHub | Địa chỉ web |
| `R2_ACCOUNT_ID` | GitHub Secrets | |
| `R2_ACCESS_KEY_ID` | GitHub Secrets | Chỉ có quyền với đúng một bucket |
| `R2_SECRET_ACCESS_KEY` | GitHub Secrets | |
| `R2_BUCKET` | GitHub | |
| `R2_PUBLIC_URL` | Vercel và GitHub | Nên dùng domain riêng khi chạy thật; `r2.dev` dành cho thử nghiệm |

## 6. Giới hạn khi làm việc

Phải hỏi chủ dự án trước khi:

- Chạy migration hoặc ghi dữ liệu vào database production.
- Deploy, push hoặc merge vào nhánh chính.
- Xóa file trên R2 hoặc tạo việc hàng loạt cho bài cũ.
- Đổi hành vi của các loại việc hiện có.
- Thêm dịch vụ có thể tính phí.

Không ghi secret vào code, log hoặc commit. Chủ dự án tự nhập secret trên Vercel và GitHub; chỉ cần nêu tên biến và nơi đặt.

Không báo "đã xong" cho phần chưa chạy thử. Ghi rõ phần nào đã kiểm tra, bằng cách nào, và phần nào chưa.
