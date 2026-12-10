import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { FileText, UploadCloud, X } from "lucide-react";
import { cn } from "@/lib/utils";

/* Drag-and-drop file zone. Controlled: `files` + `onFiles`. */
export function FileDrop({ files, onFiles, accept, multiple = false, title, hint, icon: Icon = UploadCloud }) {
  const [over, setOver] = React.useState(false);
  const input = React.useRef(null);
  const take = (list) => { const arr = [...(list || [])]; if (arr.length) onFiles(multiple ? arr : arr.slice(0, 1)); };
  return (
    <div className="space-y-2">
      <motion.button type="button" onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
        animate={{ scale: over ? 1.015 : 1 }} transition={{ type: "spring", stiffness: 400, damping: 28 }}
        className={cn("group flex w-full flex-col items-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-center transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          over ? "border-brand bg-brand/6" : "hover:border-muted-foreground/50 hover:bg-muted/40")}>
        <motion.div animate={{ y: over ? -3 : 0 }} className={cn("grid size-10 place-items-center rounded-full transition-colors", over ? "bg-brand/15 text-brand" : "bg-muted text-muted-foreground group-hover:text-foreground")}><Icon className="size-5" /></motion.div>
        <div className="text-sm font-medium">{title}</div>
        <div className="text-muted-foreground text-xs">{hint}</div>
        <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={(e) => { take(e.target.files); e.target.value = ""; }} />
      </motion.button>
      <AnimatePresence initial={false}>
        {files.map((f) => (
          <motion.div key={f.name} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <div className="bg-muted/50 flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs">
              <FileText className="text-muted-foreground size-3.5" /><span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
              <span className="text-muted-foreground">{(f.size / 1024).toFixed(0)} KB</span>
              <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => onFiles(files.filter((x) => x !== f))} aria-label={`Remove ${f.name}`}><X className="size-3.5" /></button>
            </div>
          </motion.div>))}
      </AnimatePresence>
    </div>
  );
}
