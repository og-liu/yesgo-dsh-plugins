import { test } from 'node:test'
import assert from 'node:assert/strict'
import { columns, csv, parseSheet, templateRows, toLines } from '../shared/sheet.js'

test('采购模板可以直接上传，保留三条示例的厂家和数量', () => {
  const [head, ...examples] = templateRows
  assert.deepEqual(head, ['商品名', '通用名', '规格', '单位', '生产厂家', '采购数量'])
  assert.deepEqual(examples.map((row) => row[5]), [5, 10, 3])
  assert.ok(examples.every((row) => row.length === 6 && row[4].startsWith('示例·')))
  const lines = toLines(templateRows)
  assert.deepEqual(lines.map((line) => line.factory_name), examples.map((row) => row[4]))
  assert.deepEqual(lines.map((line) => line.quantity), [5, 10, 3])
})

test('示例与自填商品按原顺序一起询价，其他列的示例前缀也不影响导入', () => {
  const real = ['商品甲', '', '', '', '厂家甲', 6]
  const lines = toLines([columns, real, templateRows[2]])
  assert.deepEqual(lines.map((line) => [line.product_name, line.quantity]), [['商品甲', 6], ['布洛芬混悬液', 10]])
  assert.equal(toLines(csv('商品名,企业\n商品甲,示例·乙制药厂'))[0].product_name, '商品甲')
})

test('旧版带注释、括号和引号的制表符清单按表头映射，不把规格当成数量', () => {
  const rows = csv(
    '\ufeff# 填写说明，保留表头\r\n\r\n' +
      "生产企业\t'通用名称'\t规格包装\t包装单位\t采购数量（盒）\t备注\r\n" +
      '厂家甲\t品名甲\t2\t盒\t\t紧急\r\n' +
      '\t\t\t\t\t只写了备注\r\n' +
      '厂家乙\t品名乙\t10 ml\t支\t4\t\r\n',
  )
  assert.deepEqual(toLines(rows), [
    { product_name: '', standard_name: '品名甲', norms: '2', unit: '盒', factory_name: '厂家甲', quantity: 1 },
    { product_name: '', standard_name: '品名乙', norms: '10 ml', unit: '支', factory_name: '厂家乙', quantity: 4 },
  ])
})

test('一列商品名可询价，表头缺失、重复或数量不完整时提示核对', () => {
  assert.equal(toLines(csv('商品名(必填)\n品名甲'))[0].quantity, 1)
  assert.throws(() => toLines(csv('品名甲,3\n品名乙,5')), /无法识别/)
  assert.throws(() => toLines(csv('商品名,数量,采购数量(盒)\n品名甲,2,5')), /重复/)
  assert.throws(() => toLines([columns, ['', '', '', '', '', 6]]), /缺少商品名/)
  assert.throws(() => toLines(csv('商品名,数量\n品名甲,3.8')), /整数/)
})

test('失败明细沿用表格中的实际列顺序和空数量，不带入备注、说明或多余字段', () => {
  const result = parseSheet([
    ['', '# 填写说明'],
    ['备注', '包装单位', '数量（件）', '名称', '规格包装', '内部编号'],
    ['加急', '件', '', '商品甲', '3', '001'],
    ['仅备注'],
    ['', '袋', 7, '商品乙', '10g', '002'],
  ])
  assert.deepEqual(result.columns, ['单位', '采购数量', '商品名', '规格'])
  assert.deepEqual(result.rows, [
    ['件', '', '商品甲', '3'],
    ['袋', '7', '商品乙', '10g'],
  ])
  assert.deepEqual(result.lines.map((line) => line.quantity), [1, 7])
  assert.doesNotMatch(JSON.stringify(result), /加急|说明|备注|编号|001|002/)
})
