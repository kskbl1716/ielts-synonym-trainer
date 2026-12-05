'use strict';
/* V10 词书定义（构建期校验 + 运行时注入页面）
   words 字段 = 该书当前实际词数（M5 接入后校准；oxford 3000 为目标值，接入后校准）；
   构建时与实际 b 计数不一致仅告警。页面显示的实际词数以运行时统计为准。
   zone: 'l' = 听力专区 / 'w' = 书写专区 / 'both' = 两专区通用 */
const BOOKS = [
  {id:'default',   name:'内置词库',     desc:'网站原有全部词',         icon:'📖', zone:'both', source:'自有',                          license:'自有',           words:2274},
  {id:'jianqiao',  name:'真题高频',     desc:'剑桥 4-19 真题高频词',    icon:'📚', zone:'both', source:'chunsi-w/ielts-vocab-cloudflare', license:'MIT',            words:450},
  {id:'listening', name:'听力拼写',     desc:'听力填空高频答案与场景词', icon:'🎧', zone:'l',    source:'yuqingsong71/IELTS-listening-vocabulary + Section 1-4 场景扩充', license:'公开仓库（无 LICENSE）· 事实性词表 + 本站原创加工', words:876},
  {id:'zhenjing',  name:'雅思真经',     desc:'雅思真经核心词汇',        icon:'📗', zone:'both', source:'hefengxian/ielts-vocabulary',      license:'MIT',            words:938},
  {id:'awl',       name:'学术词汇 AWL', desc:'学术词汇表（Coxhead）',   icon:'🎓', zone:'both', source:'Coxhead，惠灵顿维多利亚大学',      license:'开放教育免费使用', words:570},
  {id:'band9',     name:'Band 9 高分表达', desc:'高分替换表达',         icon:'🏅', zone:'both', source:'learning-zone/ielts-materials',    license:'MIT',            words:154},
  {id:'oxford',    name:'牛津基础词',   desc:'牛津核心基础与实用词（含 1300+ 高频词）', icon:'🇬🇧', zone:'both', source:'OUP Oxford 3000 + 高频实用扩充', license:'需署名 + 非商用', words:1352},
  {id:'nawl',      name:'NAWL 学术新词', desc:'非 AWL 的高频学术词',        icon:'🔬', zone:'both', source:'NAWL（Browne, Culligan & Phillips, newgeneralservicelist.org）', license:'开放学术词表（需署名）', words:950},
  {id:'spoken',    name:'口语话题词',     desc:'雅思口语 Part1-3 话题词汇',  icon:'🗣️', zone:'l',    source:'本工具链按雅思口语高频话题汇编',   license:'自有',           words:227},
  {id:'camb',      name:'剑桥18-20话题词', desc:'剑桥 18-20 真题高频话题词',  icon:'📕', zone:'both', source:'本工具链按剑桥 18-20 高频话题汇编（非抓取原文）', license:'自有', words:200},
  {id:'chart',     name:'写作图表词',     desc:'雅思写作 Task1 图表描述语言', icon:'📈', zone:'w',    source:'本工具链按 Task1 图表语言汇编',     license:'自有',           words:302},
  {id:'task2',     name:'写作大作文 Task 2', desc:'Task 2 高分论证与话题表达（5 大单元）', icon:'✍️', zone:'w', source:'本工具链按 Task 2 议论文功能与话题汇编', license:'自有', words:208, units:require('./v12-task2-add.js').TASK2_UNITS},
  {id:'reading',   name:'阅读高频主题与改写', desc:'生态/地质/生物/考古阅读词与同义改写（5 大单元）', icon:'🔎', zone:'both', source:'本工具链按雅思阅读高频学科与改写汇编', license:'自有', words:122, units:require('./v12-reading-add.js').READING_UNITS},
  {id:'part2',     name:'口语 Part2 专题', desc:'人物/地点/物品/经历/事件/活动', icon:'🗂️', zone:'l',    source:'本工具链按口语 Part2 六大话题汇编', license:'自有',           words:344},
  {id:'phrasal',   name:'学术短语动词',   desc:'雅思高频学术短语动词',       icon:'🔗', zone:'both', source:'本工具链按学术短语动词汇编',       license:'自有',           words:208},
  {id:'new-oriental-ielts',name:'新东方雅思词汇（乱序版）',desc:'词根＋联想记忆法 · 原书 50 个 Word List',icon:'📘',zone:'both',source:'用户提供的原书目录 · WordCatcher v0.16.0 词表',license:'学习内容保留原来源条款',words:3540,units:require('./new-oriental-ielts.json').units}
];
module.exports = { BOOKS };
