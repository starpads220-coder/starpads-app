import React from "react";
import { Document, Page, Text, View } from "@react-pdf/renderer";
import { pdfStyles as styles } from "./PDFStyles";
import type { buildInventoryReport } from "@/lib/inventory-report";
import { inventoryTypeLabel } from "@/lib/inventory-accounting";
import { MATERIAL_CATALOG } from "@/lib/material-catalog";

type Report = ReturnType<typeof buildInventoryReport>;
const number = (value: number) => value.toLocaleString("en-UG", { maximumFractionDigits: 2 });
const widths = ["15%", "30%", "13%", "13%", "14%", "15%"];

function Row({ cells, widths: columns, header = false }: { cells: string[]; widths: string[]; header?: boolean }) {
  return <View style={{ flexDirection: "row" }} wrap={false}>{cells.map((cell, index) =>
    <View key={index} style={[header ? styles.tableColHeader : styles.tableCol, { width: columns[index] }]}>
      <Text style={header ? styles.tableCellHeader : styles.tableCell}>{cell}</Text>
    </View>)}</View>;
}

export function InventoryPDF({ report }: { report: Report }) {
  const page = { ...styles.page, paddingBottom: 58 };
  const generated = new Date().toLocaleString("en-GB", { timeZone: "Africa/Nairobi" });
  const footer = <Text style={styles.footer} fixed render={({ pageNumber, totalPages }) =>
    `Generated ${generated} EAT   |   Page ${pageNumber} of ${totalPages}`} />;
  const summary = [
    ["Raw and packaging materials", report.opening.rawValue, report.closing.rawValue],
    ["Work in progress value", report.opening.wipValue, report.closing.wipValue],
    ["Finished goods value", report.opening.finishedValue, report.closing.finishedValue],
    ["Inventory supplier payable", report.openingPayable, report.closingPayable],
  ] as const;
  return <Document><Page size="A4" style={page}>
    <View style={styles.header}><Text style={styles.title}>Star Durable Pads</Text><Text style={styles.subtitle}>Inventory Report | {report.period}</Text></View>
    <View style={styles.summaryBox}><Text style={styles.summaryTitle}>Inventory balances (UGX)</Text>
      <Row header widths={["50%", "25%", "25%"]} cells={["Account", "Opening", "Closing"]} />
      {summary.map(([label, opening, closing]) => <Row key={label} widths={["50%", "25%", "25%"]}
        cells={[label, number(opening), number(closing)]} />)}
    </View>
    <View style={styles.section}><Text style={styles.sectionTitle}>Materials by stock unit</Text>
      <Text style={styles.summaryText}>Opening + received + returned - issued - losses = closing.</Text>
      <View style={styles.table}><Row header widths={["23%", "10%", "11%", "12%", "11%", "11%", "11%", "11%"]}
        cells={["Material", "Unit", "Opening", "Received", "Returned", "Issued", "Loss", "Closing"]} />
        {report.materials.map(row => <Row key={row.name} widths={["23%", "10%", "11%", "12%", "11%", "11%", "11%", "11%"]}
          cells={[row.name, row.unit, number(row.openingQuantity), number(row.received), number(row.returned),
            number(row.issued), number(row.loss), number(row.closingQuantity)]} />)}
      </View>
      <Text style={{ ...styles.summaryText, marginTop: 6 }}>Closing values by material</Text>
      <View style={styles.table}><Row header widths={["50%", "25%", "25%"]} cells={["Material", "Opening UGX", "Closing UGX"]} />
        {report.materials.map(row => <Row key={row.name} widths={["50%", "25%", "25%"]}
          cells={[row.name, number(row.openingValue), number(row.closingValue)]} />)}</View>
    </View>
    <View style={styles.section}><Text style={styles.sectionTitle}>Finished goods by product (pads)</Text>
      {report.finishedGoods.length ? <View style={styles.table}>
        <Row header widths={["27%", "12%", "12%", "12%", "10%", "12%", "15%"]}
          cells={["Product", "Opening", "Added", "Sold", "Loss", "Closing", "Closing UGX"]} />
        {report.finishedGoods.map(row => <Row key={row.name} widths={["27%", "12%", "12%", "12%", "10%", "12%", "15%"]}
          cells={[row.name, number(row.openingQuantity), number(row.added), number(row.sold), number(row.loss),
            number(row.closingQuantity), number(row.closingValue)]} />)}
      </View> : <Text style={styles.summaryText}>No finished-goods movements or balances through this period.</Text>}
      {report.finishedGoods.length > 0 && <View style={{ ...styles.table, marginTop: 6 }}>
        <Row header widths={["50%", "25%", "25%"]} cells={["Product value", "Opening UGX", "Closing UGX"]} />
        {report.finishedGoods.map(row => <Row key={row.name} widths={["50%", "25%", "25%"]}
          cells={[row.name, number(row.openingValue), number(row.closingValue)]} />)}
      </View>}
    </View>
    <View style={styles.section}><Text style={styles.sectionTitle}>Activities in the selected period</Text>
      {report.activities.length ? <View style={styles.table}><Row header widths={["60%", "15%", "25%"]}
        cells={["Activity", "Entries", "Value UGX"]} />
        {report.activities.map(row => <Row key={row.label} widths={["60%", "15%", "25%"]}
          cells={[row.label, number(row.count), number(row.amount)]} />)}</View>
        : <Text style={styles.summaryText}>No inventory activities in this period. Closing balances include earlier entries.</Text>}
    </View>
    <View style={styles.signature} wrap={false}><Text style={styles.signatureLine}>Authorised Signature</Text></View>
    {footer}
  </Page>
  <Page size="A4" style={page}>
    <View style={styles.header}><Text style={styles.title}>Inventory activity detail</Text><Text style={styles.subtitle}>{report.period} | {report.periodEntries.length} entries</Text></View>
    <View style={styles.table}><Row header widths={widths} cells={["Date", "Activity", "Item", "Quantity", "Value UGX", "Reference"]} />
      {report.periodEntries.map(entry => {
        const quantity = entry.finishedPacks ? `${number(entry.finishedPacks)} packs` :
          entry.stockQuantity || entry.metres ? `${number(Number(entry.stockQuantity ?? entry.metres))} ${entry.stockUnit ?? "units"}` :
            entry.quantity ? `${number(Number(entry.quantity))} pads` : "-";
        return <Row key={entry.id} widths={widths} cells={[entry.date, inventoryTypeLabel(entry.type),
          entry.material ? MATERIAL_CATALOG.find(item => item.code === entry.material)?.name ?? entry.material
            : entry.finishedGood || entry.supplierName || "-",
          quantity, number(Number(entry.amount) || 0), entry.reference || "-"]} />;
      })}
    </View>
    {!report.periodEntries.length && <Text style={styles.summaryText}>No entries in the selected period.</Text>}
    {footer}
  </Page></Document>;
}
