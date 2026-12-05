import markdownit from '../vendor/report/markdown-it.mjs?v=15.0.3';

const markdown = markdownit({html:false, linkify:false}).disable(['link', 'image', 'autolink']);
const number = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:2});
const grams = value => number.format(value) + ' g';
const money = value => '¥' + number.format(value);
const escape = value => value.replace(/[\\`*_{}\[\]()#+\-.!|<>]/g, '\\$&');

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderMarkdown(source) {
  const template = document.createElement('template');
  template.innerHTML = markdown.render(source);
  for (const heading of template.content.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const level = Number(heading.tagName[1]);
    const replacement = document.createElement(level <= 2 ? 'h3' : 'h4');
    replacement.append(...heading.childNodes);
    heading.replaceWith(replacement);
  }
  return template.content;
}

export function reportDocument(year, stats) {
  const metrics = [
    ['豆库档案', number.format(stats.libraryBeanCount) + ' 包'],
    ['当前库存', grams(stats.libraryStockWeight)],
    ['年度消耗', grams(stats.consumedWeight)],
    ['消耗花费', stats.consumptionCost === null ? '未记录' : money(stats.consumptionCost)],
  ];
  const spending = stats.totalCost === null ? '入库价格未记录' : '已记录入库金额 ' + money(stats.totalCost) +
    (stats.pricedBeanCount < stats.beanCount ? '（' + stats.pricedBeanCount + '/' + stats.beanCount + ' 包有价格记录）' : '');
  const yearly = ['## 年度记录',
    '本年入库 **' + stats.beanCount + ' 包（' + grams(stats.totalWeight) + '）**，' + spending + '。',
    '本年记录消耗 **' + grams(stats.consumedWeight) + '**，' +
      (stats.consumptionCost === null ? '消耗花费未记录' : '已记录消耗花费 **' + money(stats.consumptionCost) + '**') +
      (stats.consumptionCost !== null && stats.unpricedConsumptionCount ? '（另有 ' + stats.unpricedConsumptionCount + ' 次消耗缺价格）' : '') + '。',
    '冲煮 **' + stats.brewCount + ' 次** · 品鉴 **' + stats.tastingCount + ' 次**。',
  ];
  if (stats.unknownYearCount) yearly.push('有 ' + stats.unknownYearCount + ' 包缺少入库日期，未计入年度入库统计。');
  if (stats.topConsumedBeans.length) {
    yearly.push('### 消耗最多的咖啡豆', stats.topConsumedBeans.map(({label, grams:weight}) =>
      '- **' + escape(label) + '** · ' + grams(weight)).join('\n'));
  }

  const library = ['## 豆库概况', stats.libraryBeanCount ? '当前有库存 **' + stats.libraryInStockCount + ' 包**。' : '豆库暂无记录。'];
  for (const [label, rows] of [
    ['产地', stats.libraryOrigins], ['烘焙商', stats.libraryRoasters],
    ['处理法', stats.libraryProcesses], ['品种', stats.libraryVarieties],
  ]) {
    if (rows.length) library.push('**' + label + '** · ' + rows.map(row =>
      escape(row.label) + '（' + row.count + ' 包）').join('、'));
  }
  return {year, metrics, summary:[...yearly, ...library].join('\n\n')};
}

export function fullReportMarkdown(report, analysis) {
  return ['# 豆档 · ' + report.year + ' 年度咖啡报告',
    report.metrics.map(([label, value]) => '- **' + label + '** · ' + value).join('\n'),
    report.summary,
    ...(analysis ? ['## AI 解读\n\n' + analysis] : []),
  ].join('\n\n');
}

export function renderReportSheet(sheet, report, analysis) {
  const cover = element('header', null, 'report-cover');
  cover.append(element('p', '豆档 · ' + report.year, 'report-brand'), element('h2', '年度咖啡报告'));
  const metrics = element('dl', null, 'report-metrics');
  for (const [label, value] of report.metrics) {
    const item = element('div');
    item.append(element('dt', label), element('dd', value));
    metrics.append(item);
  }
  const body = element('div', null, 'report-markdown');
  body.append(renderMarkdown(report.summary));
  if (analysis) {
    const article = element('section', null, 'report-analysis');
    article.append(element('h3', 'AI 解读'), renderMarkdown(analysis));
    body.append(article);
  }
  sheet.replaceChildren(cover, metrics, body);
}

export async function reportImage(sheet) {
  const capture = sheet.cloneNode(true);
  capture.removeAttribute('id');
  capture.classList.add('report-capture');
  capture.setAttribute('aria-hidden', 'true');
  document.body.append(capture);
  try {
    await document.fonts?.ready;
    const height = capture.scrollHeight;
    const width = capture.offsetWidth;
    const scale = Math.min(2, 4096 / height, Math.sqrt(12_000_000 / (height * width)));
    const canvas = await window.html2canvas(capture, {scale, backgroundColor:'#f2f5fa', logging:false});
    return await new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('PNG 编码失败')), 'image/png'));
  } finally {
    capture.remove();
  }
}
