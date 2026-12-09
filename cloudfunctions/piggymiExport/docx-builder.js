const { Document, Packer, Paragraph, TextRun, ImageRun, AlignmentType, HeadingLevel, Table, TableRow, TableCell, Footer, PageNumber } = require('docx');
const { rangeLabel } = require('./domain/handbook.js');
// 从图片字节中读取格式与原始尺寸：Word 需要 transformation 的像素值来保持比例。
function imageInfo(buffer) {
  if (!buffer || buffer.length < 24) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { type: 'png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) return null;
      const marker = buffer[offset + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: 'jpg', height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
      }
      offset += 2 + buffer.readUInt16BE(offset + 2);
    }
  }
  return null;
}
const accent = '923F34', muted = '625F58';
const pageWidth = 11906, margin = 900, bodyWidth = pageWidth - 2 * margin;
const run = (text, size = 21, color = '312F2C', bold = false) => new TextRun({text, size, color, bold});
const paragraph = (children, options = {}) => new Paragraph({children, ...options});
function photoOf(id, images) {
  const data = images.get(id), info = imageInfo(data);
  return info && info.width && info.height ? {...info, data} : null;
}
function picture(photo, width, height) {
  const scale = Math.min(width / photo.width, height / photo.height, 1);
  return new ImageRun({type:photo.type, data:photo.data, transformation:{
    width:Math.max(1, Math.round(photo.width * scale)), height:Math.max(1, Math.round(photo.height * scale))
  }});
}
// Inline images in one paragraph travel together when Word paginates.
function photoRows(photos, available, follow) {
  const rows = [];
  for (let start = 0; start < photos.length;) {
    const left = photos.length - start;
    const count = left === 4 ? 2 : Math.min(3, left);
    const row = photos.slice(start, start + count);
    const ratios = row.map(photo => photo.width / photo.height);
    const height = Math.min(count === 1 ? 190 : 150,
      (available - (count - 1) * 18) / ratios.reduce((sum, r) => sum + r, 0));
    const children = [];
    row.forEach((photo, i) => {
      if (i) children.push(run('  '));
      children.push(picture(photo, ratios[i] * height, height));
    });
    start += count;
    rows.push(paragraph(children, {spacing:{before:60, after:40}, keepNext:start === photos.length && follow}));
  }
  return rows;
}
const noBorder = {style:'nil',size:0,color:'FFFFFF'};
const borders = Object.fromEntries(['top','left','right','bottom','insideHorizontal','insideVertical'].map(key => [key,noBorder]));
function entryBlocks(entry, images, showComments) {
  const photos = entry.photoIds.map(id => photoOf(id, images)).filter(Boolean);
  const comments = showComments ? entry.comments : [];
  const lines = entry.lines.map(line => paragraph([run(line)], {spacing:{after:45}}));
  const blocks = [paragraph([run(entry.title, 21, muted, true)], {
    spacing:{before:95,after:35}, keepNext:!!(lines.length || photos.length || comments.length)
  })];
  // Only bounded, short entries share a row with their images. Long letters flow across pages.
  if (photos.length && photos.length <= 2 && lines.length && entry.lines.join('\n').length <= 110 &&
      entry.lines.join('\n').split('\n').length <= 4) {
    const widths = [Math.floor(bodyWidth * 0.53), bodyWidth - Math.floor(bodyWidth * 0.53)];
    blocks.push(new Table({width:{size:bodyWidth,type:'dxa'},layout:'fixed',columnWidths:widths,borders,
      rows:[new TableRow({cantSplit:true,children:[lines,photoRows(photos,widths[1]/15-12,false)].map((children,i) =>
        new TableCell({width:{size:widths[i],type:'dxa'},margins:{left:0,right:100,top:0,bottom:0},children}))})]}));
  } else {
    if (photos.length && lines.length && entry.lines.at(-1).length <= 110) {
      lines[lines.length - 1] = paragraph([run(entry.lines.at(-1))], {spacing:{after:45},keepNext:true});
    }
    blocks.push(...lines,...photoRows(photos,bodyWidth/15-12,!!comments.length));
  }
  for (const comment of comments) blocks.push(paragraph([
    run(comment.author + '  ',20,muted,true),run(comment.date ? comment.date + '  ' : '',18,muted),run(comment.text,20,muted)
  ],{indent:{left:220},spacing:{before:35},border:{left:{style:'single',size:8,color:'C9AEA7',space:6}}}));
  return blocks;
}
const rule = {top:{style:'single',size:5,color:'CABDB6',space:5}};
async function buildDocument(model, images, {includeComments = true} = {}) {
  const cover = model.cover;
  const children = [paragraph([run(cover.title || '交换日记',40)],{spacing:{after:70}}),
    paragraph([run([cover.names.join(' 与 '),model.generatedLabel].filter(Boolean).join('   /   '),20,muted)])];
  if (model.range) children.push(paragraph([run('导出日期 · ' + rangeLabel(model.range),19,muted)]));
  if (cover.startDate) children.push(paragraph([run('在一起的第一天 · '+cover.startDate,19,muted)]));
  if (cover.caption) children.push(paragraph([run(cover.caption)]));
  const coverPhoto = photoOf(cover.coverPhotoId,images);
  if (coverPhoto) children.push(paragraph([picture(coverPhoto,400,145)]));
  for (const day of model.dates) {
    children.push(paragraph([run(day.heading,28,accent,true),...day.tags.map(tag => run('   '+tag,19,accent))],
      {heading:HeadingLevel.HEADING_2,border:rule,keepNext:!!day.entries.length,spacing:{before:210,after:65}}));
    for (const entry of day.entries) children.push(...entryBlocks(entry,images,includeComments));
  }
  for (const section of model.sections) {
    children.push(paragraph([run(section.heading,29,accent,true)],{heading:HeadingLevel.HEADING_1,border:rule,
      keepNext:true,spacing:{before:240,after:70}}));
    if (section.note) children.push(paragraph([run(section.note,19,muted)],{keepNext:true}));
    for (const entry of section.entries) children.push(...entryBlocks(entry,images,includeComments));
  }
  if (!model.sections.length && !model.dates.length) children.push(paragraph([run('所选部分暂时没有可导出的记录。',21,muted)],{spacing:{before:200}}));
  const footer = new Footer({children:[paragraph([run('PiggyMi   /   ',17,muted),new TextRun({children:[PageNumber.CURRENT],size:17,color:muted})],
    {alignment:AlignmentType.RIGHT})]});
  return Packer.toBuffer(new Document({styles:{default:{document:{run:{font:'Microsoft YaHei',size:21},paragraph:{spacing:{line:285}}}}},
    sections:[{properties:{page:{size:{width:pageWidth,height:16838},margin:{top:850,bottom:850,left:margin,right:margin,footer:400}}},
      footers:{default:footer},children}]}));
}
module.exports = { buildDocument, imageInfo };
