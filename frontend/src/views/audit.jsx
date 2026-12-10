import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { EmptyState, Loaded, PageHeader } from "@/components/common";
import { api } from "@/lib/api";
import { json, when } from "@/lib/format";
import { setState, useStore } from "@/lib/store";

const FILTERS = [["", "All"], ["capability.", "Capabilities"], ["spec.", "Agents"], ["grant.", "Grants"], ["approval.", "Approvals"], ["schedule.", "Schedules"]];

export default function Audit() {
  const filter = useStore((s) => s.auditFilter);
  const q = useQuery({ queryKey: ["audit", filter], placeholderData: (p) => p,
    queryFn: () => api(`/v1/console/audit?limit=300${filter ? "&action=" + encodeURIComponent(filter) : ""}`) });
  return (
    <>
      <PageHeader title="Audit log" description="Every registration, approval, decision, status change and schedule, written in the same transaction as the change." />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup value={filter || "all"} onValueChange={(v) => setState({ auditFilter: v === "all" ? "" : v })}>
          {FILTERS.map(([f, l]) => <ToggleGroupItem key={l} value={f || "all"}>{l}</ToggleGroupItem>)}
        </ToggleGroup>
        {q.data && <span className="text-muted-foreground text-xs">{q.data.length} entries</span>}
      </div>
      <Loaded q={q}>{(rows) => (
        <Card className={`py-0 transition-opacity ${q.isFetching ? "opacity-70" : ""}`}>
          {rows.length ? (
            <Table>
              <TableHeader><TableRow><TableHead className="pl-5">When</TableHead><TableHead>Actor</TableHead><TableHead>Action</TableHead><TableHead>Resource</TableHead><TableHead className="pr-5">Details</TableHead></TableRow></TableHeader>
              <TableBody>{rows.map((r, i) => (
                <TableRow key={i} className="align-top">
                  <TableCell className="text-muted-foreground pl-5 text-xs whitespace-nowrap" title={r.at}>{when(r.at)}</TableCell>
                  <TableCell className="text-sm">{r.actor}</TableCell>
                  <TableCell><Badge variant="secondary" className="font-mono">{r.action}</Badge></TableCell>
                  <TableCell className="text-xs"><div>{r.resource_type}</div><div className="text-muted-foreground font-mono">{r.resource_id}</div></TableCell>
                  <TableCell className="pr-5">
                    <Collapsible>
                      <CollapsibleTrigger className="text-muted-foreground hover:text-foreground group flex items-center gap-1 text-xs">
                        <ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />{Object.keys(r.details || {}).slice(0, 3).join(", ") || "–"}
                      </CollapsibleTrigger>
                      <CollapsibleContent><pre className="bg-muted mt-2 max-w-xl overflow-auto rounded-md p-3 font-mono text-[11px]">{json(r.details)}</pre></CollapsibleContent>
                    </Collapsible>
                  </TableCell>
                </TableRow>))}
              </TableBody>
            </Table>
          ) : <EmptyState title="No entries" />}
        </Card>
      )}</Loaded>
    </>
  );
}
