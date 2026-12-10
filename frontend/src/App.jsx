import { AnimatePresence, motion } from "motion/react";
import { AppShell } from "@/components/app-shell";
import { useRoute } from "@/lib/router";
import { useSession } from "@/lib/session";
import SignIn from "@/views/sign-in";
import AgentMap from "@/views/agent-map";
import Playground from "@/views/playground";
import Agents from "@/views/agents";
import Approvals from "@/views/approvals";
import Schedules from "@/views/schedules";
import Connect from "@/views/connect";
import Discover from "@/views/discover";
import Builder from "@/views/builder";
import Knowledge from "@/views/knowledge";
import Evals from "@/views/evals";
import Market from "@/views/market";
import Overview from "@/views/overview";
import Audit from "@/views/audit";

const VIEWS = { map: AgentMap, playground: Playground, agents: Agents, approvals: Approvals, schedules: Schedules,
  connect: Connect, discover: Discover, builder: Builder, knowledge: Knowledge, evals: Evals, market: Market,
  overview: Overview, audit: Audit };

function Splash() {
  return (
    <div className="grid min-h-svh place-items-center">
      <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="bg-foreground text-background grid size-12 place-items-center rounded-xl">
        <motion.svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <motion.path d="M6 17l6-10 6 10" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, repeat: Infinity, repeatType: "reverse" }} />
        </motion.svg>
      </motion.div>
    </div>
  );
}

export default function App() {
  const { token, who, loadingWho } = useSession();
  const route = useRoute();
  const View = VIEWS[route] || AgentMap;
  return (
    <AnimatePresence mode="wait">
      {!token || (!who && !loadingWho) ? (
        <motion.div key="signin" exit={{ opacity: 0, scale: 0.985 }} transition={{ duration: 0.25 }}><SignIn /></motion.div>
      ) : !who ? (
        <motion.div key="splash" exit={{ opacity: 0 }}><Splash /></motion.div>
      ) : (
        <motion.div key="app" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }}>
          <AppShell route={route}><View /></AppShell>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
