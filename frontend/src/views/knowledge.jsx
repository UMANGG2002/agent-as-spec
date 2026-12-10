import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { BookOpen, ChevronRight, FileText, Layers, Loader2, NotebookPen, Plug, Search, Trash2, Upload, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { confirmDialog } from "@/components/confirm";
import { FileDrop } from "@/components/file-drop";
import { Chip, CopyField, EmptyState, Field, KpiCard, Loaded, PageHeader, Stagger, StaggerItem } from "@/components/common";
import { useAction } from "@/hooks/use-action";
import { api, upload } from "@/lib/api";
import { ago, num } from "@/lib/format";
import { useSession } from "@/lib/session";
import { setState, useStore } from "@/lib/store";

const FILE_COLORS = { PDF: "bg-red-500/12 text-red-600 dark:text-red-400", DOCX: "bg-blue-500/12 text-blue-600 dark:text-blue-400", MD: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
  CSV: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400", JSON: "bg-amber-500/12 text-amber-600 dark:text-amber-400", TXT: "bg-muted text-muted-foreground" };
function FileType({ ext }) { return <span className={cn("grid h-9 w-11 shrink-0 place-items-center rounded-md font-mono text-[10px] font-bold", FILE_COLORS[ext] || FILE_COLORS.TXT)}>{ext}</span>; }

function LibraryItem({ title, meta, tags, ext, sections, onRemove }) {
  return (
    <Collapsible className="group/item rounded-lg border transition-shadow data-[state=open]:shadow-sm">
      <div className="flex items-center gap-3 p-3">
        <FileType ext={ext} />
        <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{title}</div><div className="text-muted-foreground truncate text-xs">{meta}</div></div>
          <div className="hidden flex-wrap justify-end gap-1 md:flex">{tags.map((t) => <Chip key={t} className="h-5 font-sans text-[10px]">{t}</Chip>)}</div>
          <ChevronRight className="text-muted-foreground size-4 shrink-0 transition-transform group-data-[state=open]/item:rotate-90" />
        </CollapsibleTrigger>
        <Button size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={onRemove} aria-label={`Remove ${title}`}><Trash2 /></Button>
      </div>
      <CollapsibleContent>
        <div className="bg-muted/30 max-h-80 space-y-2 overflow-auto border-t p-3">{sections}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export default function Knowledge() {
  const { who } = useSession();
  const qc = useQueryClient();
  const term = useStore((s) => s.kbQ);
  const [text, setText] = React.useState(term);
  const docs = useQuery({ queryKey: ["kb-docs"], queryFn: () => api("/knowledge/documents") });
  const hits = useQuery({ queryKey: ["kb-search", term], enabled: !!term, queryFn: () => api(`/knowledge/search?q=${encodeURIComponent(term)}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["kb-docs"] }); qc.invalidateQueries({ queryKey: ["kb-search"] }); };
  const [files, setFiles] = React.useState([]);
  const [tags, setTags] = React.useState("");
  const [note, setNote] = React.useState({ title: "", content: "", tags: "" });

  const [doUpload, uploading] = useAction(async () => {
    if (!files.length) throw new Error("Choose a file first.");
    let sections = 0;
    for (const file of files) {
      const fd = new FormData(); fd.append("file", file); fd.append("tags", tags);
      try { sections += (await upload("/knowledge/upload", fd)).sections; } catch (e) { throw new Error(`${file.name}: ${e.message}`); }
    }
    toast.success(`${files.length} file${files.length > 1 ? "s" : ""} indexed`, { description: `${sections} searchable sections` }); setFiles([]); refresh();
  });
  const [addNote, adding] = useAction(async () => {
    await api("/knowledge/documents", { body: { title: note.title, content: note.content, tags: note.tags.split(",").map((t) => t.trim()).filter(Boolean) } });
    toast.success("Note added"); setNote({ title: "", content: "", tags: "" }); refresh();
  });
  const [removeFile] = useAction(async (name) => {
    if (!(await confirmDialog({ title: `Remove ${name}?`, description: "All of its sections are deleted from the knowledge base.", action: "Remove", destructive: true }))) return;
    await api(`/knowledge/files/${encodeURIComponent(name)}`, { method: "DELETE" }); toast.success("Removed"); refresh();
  });
  const [removeDoc] = useAction(async (id) => {
    if (!(await confirmDialog({ title: "Remove this note?", action: "Remove", destructive: true }))) return;
    await api(`/knowledge/documents/${encodeURIComponent(id)}`, { method: "DELETE" }); toast.success("Removed"); refresh();
  });

  const mcp = `${(who.public_base_url || location.origin).replace(/\/$/, "")}/v1/mcp/cap_kb_${who.tenant_id}`;
  return (
    <>
      <PageHeader title="Knowledge" description="PRDs, product docs, finance policies, rate cards: upload them once and every agent holding the search_knowledge tool can cite them. Files are split into sections so answers quote the part that matters." />
      <Loaded q={docs}>{(all) => {
        const byFile = new Map(), notes = [];
        for (const d of all) { const f = (d.tags || []).find((t) => t.startsWith("file:")); if (f) { const k = f.slice(5); if (!byFile.has(k)) byFile.set(k, []); byFile.get(k).push(d); } else notes.push(d); }
        const ext = (n) => (n.split(".").pop() || "").toUpperCase();
        const tagsOf = (ds) => [...new Set(ds.flatMap((d) => d.tags || []).filter((t) => !t.startsWith("file:")))];
        return (
          <Stagger className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <StaggerItem><KpiCard icon={BookOpen} label="Files uploaded" value={byFile.size} accent /></StaggerItem>
              <StaggerItem><KpiCard icon={Layers} label="Searchable sections" value={all.length} /></StaggerItem>
              <StaggerItem className="md:col-span-2"><Card className="h-full justify-center gap-2 py-5"><CardContent className="space-y-2">
                <div className="text-muted-foreground flex items-center gap-2 text-xs font-medium"><Plug className="size-3.5" />Retrieval as a tool · MCP endpoint</div><CopyField value={mcp} /></CardContent></Card></StaggerItem>
            </div>
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
              <div className="min-w-0 space-y-4">
                <StaggerItem><Card className="gap-4">
                  <CardHeader><form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setState({ kbQ: text.trim() }); }}>
                    <div className="relative flex-1"><Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" /><Input className="pl-9" placeholder="Ask like an agent would: car loan documents for self-employed…" value={text} onChange={(e) => setText(e.target.value)} /></div>
                    <Button type="submit">Search</Button>{term && <Button type="button" variant="ghost" onClick={() => { setText(""); setState({ kbQ: "" }); }}><X />Clear</Button>}
                  </form></CardHeader>
                  <AnimatePresence initial={false}>{term && (
                    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                      <CardContent className="space-y-2">{hits.isLoading ? <div className="text-muted-foreground flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" />Searching…</div>
                        : (hits.data || []).length ? hits.data.map((r, i) => (
                          <motion.div key={r.document.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }} className="rounded-lg border p-3">
                            <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{r.document.title}</span><Badge variant="brand">match {Math.round(r.score * 100)}%</Badge></div>
                            <div className="text-muted-foreground mt-1.5 max-h-40 overflow-auto text-xs leading-relaxed whitespace-pre-wrap">{r.document.content}</div>
                          </motion.div>)) : <EmptyState icon={Search} title="No matches" description="Try other words, or upload the document that has the answer." />}</CardContent>
                    </motion.div>)}</AnimatePresence>
                </Card></StaggerItem>
                <StaggerItem><Card className="gap-4"><CardHeader><CardTitle>Library</CardTitle><CardAction className="text-muted-foreground text-xs">{all.length} sections</CardAction></CardHeader>
                  <CardContent className="space-y-2">
                    {[...byFile].map(([name, ds]) => (
                      <LibraryItem key={name} title={name} ext={ext(name)} tags={tagsOf(ds)} onRemove={() => removeFile(name)}
                        meta={`${ds.length} section${ds.length > 1 ? "s" : ""} · ${num(ds.reduce((n, d) => n + d.content.length, 0))} characters · added ${ago(ds[ds.length - 1].created_at)}`}
                        sections={ds.slice().reverse().map((d) => <div key={d.id} className="bg-background rounded-md border p-2.5"><div className="text-xs font-medium">{d.title}</div><div className="text-muted-foreground mt-0.5 line-clamp-3 text-[11px]">{d.content}</div></div>)} />))}
                    {notes.map((d) => (
                      <LibraryItem key={d.id} title={d.title} ext="TXT" tags={d.tags || []} onRemove={() => removeDoc(d.id)} meta={`written here · ${num(d.content.length)} characters`}
                        sections={<div className="text-xs whitespace-pre-wrap">{d.content}</div>} />))}
                    {!all.length && <EmptyState icon={FileText} title="No documents yet" description="Upload a PRD, policy or rate card to get started." />}
                  </CardContent></Card></StaggerItem>
              </div>
              <StaggerItem className="xl:sticky xl:top-20 xl:self-start"><Card className="gap-4">
                <CardHeader><CardTitle>Add knowledge</CardTitle><CardDescription>Re-uploading a file with the same name replaces it.</CardDescription></CardHeader>
                <CardContent>
                  <Tabs defaultValue="upload" className="gap-4">
                    <TabsList className="w-full"><TabsTrigger value="upload"><Upload />Upload files</TabsTrigger><TabsTrigger value="note"><NotebookPen />Write a note</TabsTrigger></TabsList>
                    <TabsContent value="upload">
                      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); doUpload(); }}>
                        <FileDrop multiple files={files} onFiles={setFiles} accept=".pdf,.docx,.md,.markdown,.txt,.html,.htm,.csv,.json" title="Drop files or click to choose" hint="PDF · DOCX · MD · TXT · HTML · CSV · JSON, up to 15 MB" />
                        <Field label="Tags (comma separated)"><Input placeholder="finance, policy, prd" value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
                        <Button type="submit" className="w-full" disabled={uploading || !files.length}>{uploading ? <Loader2 className="animate-spin" /> : <Upload />}Upload and index</Button>
                        <div className="text-muted-foreground space-y-1 text-xs"><div>Scanned PDFs need OCR first.</div>
                          <div>Samples: <a className="text-foreground underline-offset-4 hover:underline" href="/ui/samples/DriveHub_Instant_Car_Loan_PRD.md" download>PRD (.md)</a> · <a className="text-foreground underline-offset-4 hover:underline" href="/ui/samples/Partner_Lender_Rate_Card_Dec_2026.pdf" download>rate card (.pdf)</a> · <a className="text-foreground underline-offset-4 hover:underline" href="/ui/samples/Certified_Preowned_Inspection_Checklist.docx" download>checklist (.docx)</a></div></div>
                      </form>
                    </TabsContent>
                    <TabsContent value="note">
                      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); addNote(); }}>
                        <Field label="Title"><Input required value={note.title} onChange={(e) => setNote({ ...note, title: e.target.value })} /></Field>
                        <Field label="Content"><Textarea required className="min-h-36" value={note.content} onChange={(e) => setNote({ ...note, content: e.target.value })} /></Field>
                        <Field label="Tags"><Input value={note.tags} onChange={(e) => setNote({ ...note, tags: e.target.value })} /></Field>
                        <Button type="submit" variant="secondary" className="w-full" disabled={adding}>{adding && <Loader2 className="animate-spin" />}Add note</Button>
                      </form>
                    </TabsContent>
                  </Tabs>
                </CardContent>
              </Card></StaggerItem>
            </div>
          </Stagger>
        );
      }}</Loaded>
    </>
  );
}
