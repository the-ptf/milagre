const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const SEARCH_YEARS = 8;
const EVERY_MINUTES = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30];
const EVERY_HOURS = [1, 2, 3, 4, 6, 8, 12, 24];
const MINUTES_RULE = `Every N minutes must divide 60 (${EVERY_MINUTES.join(", ")})`;
const HOURS_RULE = `Every N hours must divide 24 (${EVERY_HOURS.join(", ")})`;

const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "dayOfMonth", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "dayOfWeek", min: 0, max: 7 },
];

function invalid(reason) {
  return new Error(`Invalid cron: ${reason}`);
}

function parseNumber(text, field) {
  if (!/^\d+$/.test(text)) throw invalid(`${field.name} has "${text}"`);
  const value = Number(text);
  if (value < field.min || value > field.max) {
    throw invalid(`${field.name} ${value} is outside ${field.min}-${field.max}`);
  }
  return value;
}

function parseField(text, field) {
  const values = new Set();
  for (const part of text.split(",")) {
    const [range, step, extra] = part.split("/");
    if (extra !== undefined || range === "") throw invalid(`${field.name} has "${part}"`);
    let stride = 1;
    if (step !== undefined) {
      if (!/^\d+$/.test(step) || Number(step) < 1) throw invalid(`${field.name} step "${step}"`);
      stride = Number(step);
    }
    let from;
    let to;
    if (range === "*") {
      from = field.min;
      to = field.max;
    } else if (range.includes("-")) {
      const [low, high, more] = range.split("-");
      if (more !== undefined) throw invalid(`${field.name} has "${part}"`);
      from = parseNumber(low, field);
      to = parseNumber(high, field);
      if (from > to) throw invalid(`${field.name} range "${range}" runs backwards`);
    } else {
      if (step !== undefined) throw invalid(`${field.name} step needs a range, got "${part}"`);
      from = to = parseNumber(range, field);
    }
    for (let value = from; value <= to; value += stride) values.add(value);
  }
  return values;
}

function parseCron(expr) {
  if (typeof expr !== "string") throw invalid("expected a string");
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== FIELDS.length) {
    throw invalid(`expected 5 fields, got ${expr.trim() === "" ? 0 : parts.length}`);
  }
  const cron = { dayOfMonthStartsWithStar: parts[2].startsWith("*"), dayOfWeekStartsWithStar: parts[4].startsWith("*") };
  FIELDS.forEach((field, index) => {
    cron[field.name] = parseField(parts[index], field);
  });
  if (cron.dayOfWeek.delete(7)) cron.dayOfWeek.add(0);
  return cron;
}

function everyToCron(every) {
  const match = typeof every === "string" ? /^([1-9]\d*)([mh])$/.exec(every) : null;
  if (!match) throw new Error(`Invalid every: ${JSON.stringify(every)} (use e.g. 15m or 2h)`);
  let amount = Number(match[1]);
  let unit = match[2];
  if (unit === "m" && amount >= 60 && amount % 60 === 0) {
    amount /= 60;
    unit = "h";
  }
  if (unit === "m") {
    if (!EVERY_MINUTES.includes(amount)) throw new Error(MINUTES_RULE);
    return `*/${amount} * * * *`;
  }
  if (!EVERY_HOURS.includes(amount)) throw new Error(HOURS_RULE);
  return amount === 24 ? "0 0 * * *" : `0 */${amount} * * *`;
}

function wallClock(timeZone) {
  let format;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    });
  } catch {
    throw invalid(`unknown timezone ${timeZone}`);
  }
  return (epoch) => {
    const fields = {};
    for (const part of format.formatToParts(epoch)) {
      if (part.type !== "literal") fields[part.type] = Number(part.value);
    }
    const asUtc = Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute);
    return {
      year: fields.year,
      minute: fields.minute,
      hour: fields.hour,
      dayOfMonth: fields.day,
      month: fields.month,
      dayOfWeek: new Date(asUtc).getUTCDay(),
      asUtc,
      offset: asUtc - Math.floor(epoch / MINUTE_MS) * MINUTE_MS,
    };
  };
}

function dayMatches(cron, wall) {
  if (!cron.month.has(wall.month)) return false;
  const dom = cron.dayOfMonth.has(wall.dayOfMonth);
  const dow = cron.dayOfWeek.has(wall.dayOfWeek);
  return cron.dayOfMonthStartsWithStar || cron.dayOfWeekStartsWithStar ? dom && dow : dom || dow;
}

function firstInstant(read, wallUtc) {
  const guess = wallUtc - read(wallUtc).offset;
  const offsets = new Set([read(guess - 6 * HOUR_MS).offset, read(guess + 6 * HOUR_MS).offset]);
  const instants = [...offsets].map((offset) => wallUtc - offset).sort((a, b) => a - b);
  return instants.find((instant) => read(instant).asUtc === wallUtc) ?? null;
}

const ascending = (values) => [...values].sort((a, b) => a - b);

function nextRun(expr, timeZone, after) {
  const cron = parseCron(expr);
  const read = wallClock(timeZone);
  const start = Math.floor(after / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  const from = read(start);
  const hours = ascending(cron.hour);
  const minutes = ascending(cron.minute);
  let day = Date.UTC(from.year, from.month - 1, from.dayOfMonth);
  const lastDay = Date.UTC(from.year + SEARCH_YEARS, from.month - 1, from.dayOfMonth);
  while (day <= lastDay) {
    const date = new Date(day);
    const month = date.getUTCMonth() + 1;
    if (!cron.month.has(month)) {
      day = Date.UTC(date.getUTCFullYear(), month, 1);
      continue;
    }
    if (dayMatches(cron, { month, dayOfMonth: date.getUTCDate(), dayOfWeek: date.getUTCDay() })) {
      for (const hour of hours) {
        for (const minute of minutes) {
          const wallUtc = day + hour * HOUR_MS + minute * MINUTE_MS;
          if (wallUtc < from.asUtc) continue;
          const instant = firstInstant(read, wallUtc);
          if (instant !== null && instant >= start) return instant;
        }
      }
    }
    day += DAY_MS;
  }
  throw new Error(`No run within ${SEARCH_YEARS} years`);
}

module.exports = { everyToCron, nextRun, parseCron };
