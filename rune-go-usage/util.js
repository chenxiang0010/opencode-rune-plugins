// Number and text helpers on top of the host's I18n service.

function create(ctx) {
  const i18n = ctx.GetService("I18n");
  const f = {};

  f.t = function t(key, args) {
    return i18n.T(key, args);
  };

  // The language's decimal separator ("," in es/de/fr), read once per language from a value that needs one
  // decimal either way, so it does not depend on fraction rounding.
  let separator = undefined;
  let separatorOf = undefined;
  function decimalSeparator() {
    const locale = i18n.Locale().id;
    if (separator === undefined || separatorOf !== locale) {
      const sample = i18n.Number(1.5, { maxFraction: 1 });
      const m = /1(\D)5/.exec(String(sample));
      separator = m ? m[1] : ".";
      separatorOf = locale;
    }
    return separator;
  }

  f.whole = function whole(value) {
    return i18n.Number(Math.floor(value + 0.5), { maxFraction: 0 });
  };

  // Always `digits` decimals, with the language's decimal separator ("196.0", "196,0").
  f.decimal = function decimal(value, digits) {
    let text = Math.max(0, value).toFixed(digits);
    const sep = decimalSeparator();
    if (sep !== ".") {
      text = text.split(".").join(sep);
    }
    return text;
  };

  // Compact with at most `digits` decimals, built here instead of through the host's compact
  // notation: some Rune builds drop the requested fraction digits (6b where the value is 6.3b).
  f.compactDigits = function compactDigits(value, digits) {
    const abs = Math.abs(value);
    let unit = 1;
    let suffix = "";
    if (abs >= 1e9) {
      unit = 1e9;
      suffix = "b";
    } else if (abs >= 1e6) {
      unit = 1e6;
      suffix = "m";
    } else if (abs >= 1e3) {
      unit = 1e3;
      suffix = "k";
    }
    if (unit === 1) {
      return f.whole(value);
    }
    // 999.96m at one decimal rounds to 1000.0m: show it as 1b instead.
    const factor = Math.pow(10, digits);
    if (Math.floor((abs / unit) * factor + 0.5) / factor >= 1000) {
      if (unit === 1e3) {
        unit = 1e6;
        suffix = "m";
      } else if (unit === 1e6) {
        unit = 1e9;
        suffix = "b";
      }
    }
    let text = f.decimal(value / unit, digits);
    if (digits > 0) {
      const sep = decimalSeparator();
      text = text.replace(/0+$/, "");
      if (text.slice(-1) === sep) {
        text = text.slice(0, -1);
      }
    }
    return text + suffix;
  };

  f.compact = function compact(value) {
    return f.compactDigits(value, Math.abs(value) >= 1e9 ? 2 : 1);
  };

  f.money = function money(value) {
    const digits = value > 0 && value < 1 ? 2 : value >= 1000 ? 0 : 2;
    return i18n.Number(value, { style: "currency", currency: "USD", maxFraction: digits });
  };

  f.percent = function percent(value) {
    if (value > 0 && value < 0.1) {
      return "<" + f.decimal(0.1, 1) + "%";
    }
    return f.decimal(value, 1) + "%";
  };

  f.tps = function tps(value) {
    return f.t("stats.speed", { tps: f.decimal(value, 1) });
  };

  return f;
}

module.exports = { new: create };
