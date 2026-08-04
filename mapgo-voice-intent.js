/**
 * MapGo Voice Intent Parser
 * Xử lý lệnh giọng nói tiếng Việt bằng keyword/regex matching — HOÀN TOÀN MIỄN PHÍ
 * Không gọi API AI trả phí (Claude/GPT) cho từng câu lệnh.
 * Chỉ dùng AI (nếu có) làm fallback khi không khớp intent nào — tùy chọn, có thể tắt.
 */

// ============ DANH BẠ / ĐỊA ĐIỂM ĐÃ LƯU (tùy chỉnh theo dữ liệu thực tế) ============
const SAVED_PLACES = {
  "nhà": { lat: 0, lng: 0 },
  "kho hiệp thành": { lat: 0, lng: 0 },
  "kho lộc vàng": { lat: 0, lng: 0 },
  "kho thông cúc": { lat: 0, lng: 0 },
};

const SAVED_CONTACTS = {
  "kho hiệp thành": "0900000001",
  "kho lộc vàng": "0900000002",
  "kho thông cúc": "0900000003",
};

// ============ CHUẨN HÓA CHUỖI (bỏ dấu để so khớp linh hoạt hơn) ============
function normalize(str) {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .trim();
}

// ============ DANH SÁCH INTENT: pattern -> tool_name ============
const INTENTS = [
  {
    name: "navigate_to",
    patterns: [/^(dan duong|chi duong|di den|toi)\s+(den\s+)?(.+)/i],
    extract: (m) => ({ destination: m[3].trim() }),
  },
  {
    name: "road_alert_query",
    patterns: [
      /con bao xa (toi|den)\s+(.+)/i,
      /(co )?ban toc do (doan nay|khong)/i,
      /den giao thong (phia truoc|con hoat dong khong)/i,
    ],
    extract: (m) => ({ raw: m[0] }),
  },
  {
    name: "vehicle_query",
    patterns: [
      /xe nao dang chay/i,
      /tai xe (.+) dang o dau/i,
      /xe\s+([a-z0-9\-]+)\s+toc do bao nhieu/i,
    ],
    extract: (m) => ({ raw: m[0], match: m[1] || null }),
  },
  {
    name: "dashcam_query",
    patterns: [
      /tim anh (chup )?luc (.+)/i,
      /anh gan (.+)/i,
    ],
    extract: (m) => ({ query: m[2] || m[1] }),
  },
  {
    name: "weather_query",
    patterns: [/troi co mua khong/i, /du bao (thoi tiet )?(chieu nay|hom nay|ngay mai)/i],
    extract: (m) => ({ raw: m[0] }),
  },
  {
    name: "open_settings",
    patterns: [/mo cai dat\s*(.*)/i],
    extract: (m) => ({ target: m[1]?.trim() || "main" }),
  },
  {
    name: "make_call",
    patterns: [/goi (cho |dien )?(.+)/i],
    extract: (m) => ({ target: m[2].trim() }),
  },
  {
    name: "send_sms",
    patterns: [/nhan tin (cho |bao |den )?(.+)/i],
    extract: (m) => ({ target: m[2].trim() }),
  },
  {
    name: "task_query",
    patterns: [
      /hom nay co lich (gi|giao hang gi)/i,
      /them viec[:\s]+(.+)/i,
    ],
    extract: (m) => ({ action: m[1]?.includes("them") ? "add" : "list", content: m[1] || null }),
  },
];

// ============ HÀM CHÍNH: parseIntent ============
function parseIntent(rawText) {
  const text = normalize(rawText);

  for (const intent of INTENTS) {
    for (const pattern of intent.patterns) {
      const match = text.match(pattern);
      if (match) {
        return {
          tool: intent.name,
          params: intent.extract(match),
          confidence: "keyword_match",
        };
      }
    }
  }

  // Không khớp intent nào -> trả về null để caller quyết định
  // (có thể fallback sang AI, hoặc trả lời "Xin lỗi, mình chưa hiểu")
  return null;
}

// ============ THỰC THI TOOL (map tool_name -> action thật) ============
async function executeTool(tool, params) {
  switch (tool) {
    case "navigate_to": {
      const key = normalize(params.destination);
      const place = SAVED_PLACES[key];
      if (place) {
        return { action: "route", lat: place.lat, lng: place.lng };
      }
      // Không có trong danh sách đã lưu -> geocode qua Nominatim (miễn phí, OSM)
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(params.destination)}`
      );
      const data = await res.json();
      if (data[0]) {
        return { action: "route", lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
      }
      return { action: "error", message: "Không tìm thấy địa điểm: " + params.destination };
    }

    case "make_call": {
      const key = normalize(params.target);
      const phone = SAVED_CONTACTS[key] || params.target; // nếu không có trong danh bạ, coi target là số điện thoại
      return { action: "dial", phone };
    }

    case "send_sms": {
      const key = normalize(params.target);
      const phone = SAVED_CONTACTS[key] || params.target;
      return { action: "sms_compose", phone };
    }

    case "open_settings":
      return { action: "open_settings", target: params.target };

    case "weather_query":
      // Gọi Open-Meteo (miễn phí) - MapGo đã tích hợp sẵn theo dữ liệu trước đó
      return { action: "show_weather" };

    case "vehicle_query":
    case "dashcam_query":
    case "road_alert_query":
    case "task_query":
      // Các tool này cần nối vào dữ liệu nội bộ (fleet, dashcam DB, lịch công việc wktk4/wksh4)
      // Trả về params để phần backend/localStorage xử lý tiếp
      return { action: tool, params };

    default:
      return { action: "unknown" };
  }
}

// ============ VÍ DỤ SỬ DỤNG (kết hợp với Vietnamese TTS đã có) ============
async function handleVoiceCommand(rawText, speak /* hàm TTS có sẵn trong MapGo */) {
  const intent = parseIntent(rawText);

  if (!intent) {
    speak("Xin lỗi, mình chưa hiểu yêu cầu. Anh nói lại giúp em nhé.");
    return;
  }

  const result = await executeTool(intent.tool, intent.params);

  switch (result.action) {
    case "route":
      speak("Đang dẫn đường đến " + (intent.params.destination || "điểm đến"));
      // gọi hàm route OSRM có sẵn: routeTo(result.lat, result.lng)
      break;
    case "dial":
      speak("Đang gọi " + intent.params.target);
      // window.location.href = "tel:" + result.phone;
      break;
    case "error":
      speak(result.message);
      break;
    default:
      speak("Đã nhận lệnh " + intent.tool);
  }

  return result;
}

// Export cho dùng trong MapGo (nếu dùng module) hoặc gắn vào window (nếu single-file HTML)
if (typeof module !== "undefined") {
  module.exports = { parseIntent, executeTool, handleVoiceCommand };
} else {
  window.MapGoVoice = { parseIntent, executeTool, handleVoiceCommand };
}
