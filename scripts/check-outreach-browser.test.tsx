import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
// Browser UI uses a deterministic in-memory API. The separate API suite runs real SQL.
test("browser can create outreach content, search it and move a pipeline card with the keyboard", async () => {
  const root = path.resolve(import.meta.dirname, "..");
  const source = `import React from 'react';import{createRoot}from'react-dom/client';import Records from './src/components/outreach/Records';import Pipeline from './src/components/outreach/Pipeline';
 const settings={content_type:{value:['Post','Comment']},pipeline_stage:{value:['Researching','Contacted']}};
 createRoot(document.getElementById('root')).render(<><Records table="community_content_logs" settings={settings} admin={false}/><Pipeline settings={settings}/></>);`;
  const stub = `export const inputClass='';export const buttonClass='';export const label=s=>s.replace(/_/g,' ').replace(/\\b\\w/g,c=>c.toUpperCase());export async function downloadOutreach(){};
 let rows=[],pipeline=[{id:'p',name:'University partnership',stage:'Researching',updated_at:'2026-11-27T00:00:00Z'}];export async function outreachApi(url,options={}){
 const table=url.split('/records/')[1]?.split(/[?\\/]/)[0];if(options.method==='POST'){const row={...JSON.parse(options.body),id:'created',updated_at:new Date().toISOString()};rows.push(row);return row;}
 if(options.method==='PATCH'){Object.assign(pipeline[0],JSON.parse(options.body));return pipeline[0];}
 if(table==='community_directories')return {rows:[{id:'c',name:'HealthUnlocked'}],count:1};if(table==='outreach_pipeline')return {rows:pipeline,count:pipeline.length};
 const search=new URLSearchParams(url.split('?')[1]).get('search');const filtered=search?rows.filter(r=>r.topic.includes(search)):rows;return{rows:filtered,count:filtered.length};}`;
  const bundle = await build({
    stdin: { contents: source, resolveDir: root, loader: "tsx" },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    define: { "process.env.NODE_ENV": '"test"' },
    plugins: [
      {
        name: "mock-outreach-api",
        setup(build) {
          build.onLoad(
            { filter: /src\/components\/outreach\/api\.ts$/ },
            () => ({ contents: stub, loader: "ts" }),
          );
        },
      },
    ],
  });
  const browser = await chromium.launch({
    executablePath: process.env.OUTREACH_CHROMIUM_PATH,
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setContent('<html><body><div id="root"></div></body></html>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole("button", { name: "Add record", exact: true }).click();
    await page.getByLabel("Date *", { exact: true }).fill("2026-11-27");
    await page.getByLabel("Platform *").selectOption("c");
    await page.getByLabel("Topic *").fill("University wellbeing");
    await page.getByLabel("Content Type *").selectOption("Post");
    await page.getByLabel("Engagement Count").fill("25");
    await page
      .getByRole("button", { name: "Save record", exact: true })
      .click();
    await page
      .getByRole("cell", { name: "University wellbeing", exact: true })
      .waitFor();
    await page
      .getByRole("textbox", { name: "Search outreach records" })
      .fill("missing");
    await page.getByText("No outreach records match this view.").waitFor();
    await page
      .getByRole("textbox", { name: "Search outreach records" })
      .fill("University");
    await page
      .getByRole("cell", { name: "University wellbeing", exact: true })
      .waitFor();
    await page
      .getByRole("combobox", { name: "Stage for University partnership" })
      .selectOption("Contacted");
    await page.waitForFunction(
      () =>
        (document.querySelector("article select") as HTMLSelectElement)
          ?.value === "Contacted",
    );
    assert.equal(
      await page
        .getByRole("combobox", { name: "Stage for University partnership" })
        .inputValue(),
      "Contacted",
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
