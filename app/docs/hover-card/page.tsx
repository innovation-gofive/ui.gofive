import { Package } from "lucide-react"

import { CodeBlock } from "@/components/docs/code-block"
import { ComponentPreview } from "@/components/docs/component-preview"
import { DocH2, DocPage } from "@/components/docs/doc-page"
import { InstallTabs } from "@/components/docs/install-tabs"
import { PropsTable } from "@/components/docs/props-table"
import { Button } from "@/registry/new-york/ui/button"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/registry/new-york/ui/hover-card"

const toc = [
  { title: "Installation", href: "#installation" },
  { title: "Usage", href: "#usage" },
  { title: "API Reference", href: "#api-reference" },
]

export default function HoverCardPage() {
  return (
    <DocPage
      breadcrumb={["Components", "Hover Card"]}
      title="Hover Card"
      description="Preview rich content in a floating panel when a trigger receives pointer hover or keyboard focus."
      toc={toc}
    >
      <DocH2 id="installation">Installation</DocH2>
      <InstallTabs component="@gofive/hover-card" />

      <DocH2 id="usage">Usage</DocH2>
      <ComponentPreview className="min-h-36">
        <HoverCard openDelay={150} closeDelay={100}>
          <HoverCardTrigger asChild>
            <Button type="button" variant="outline">Preview product</Button>
          </HoverCardTrigger>
          <HoverCardContent side="bottom" align="center">
            <div className="flex items-center gap-3">
              <div className="grid size-12 place-items-center rounded-lg bg-muted text-muted-foreground">
                <Package aria-hidden className="size-6" />
              </div>
              <div>
                <p className="text-sm font-semibold">USB-C travel adapter</p>
                <p className="text-xs text-muted-foreground">SKU ADP-104 · 24 in stock</p>
              </div>
            </div>
          </HoverCardContent>
        </HoverCard>
      </ComponentPreview>
      <CodeBlock
        className="mt-4"
        code={`import { HoverCard, HoverCardTrigger, HoverCardContent } from "@/components/ui/gofive/hover-card"

<HoverCard openDelay={150} closeDelay={100}>
  <HoverCardTrigger asChild>
    <button type="button">Preview product</button>
  </HoverCardTrigger>
  <HoverCardContent side="right" align="center" className="w-auto">
    <p>USB-C travel adapter · 24 in stock</p>
  </HoverCardContent>
</HoverCard>`}
      />
      <p className="mt-3 text-sm text-muted-foreground">
        Use the card for supplemental information. Keep essential details and
        actions available in the main interface.
      </p>

      <DocH2 id="api-reference">API Reference</DocH2>
      <PropsTable rows={[
        { prop: "openDelay", type: "number", default: "700", desc: "Milliseconds before the card opens" },
        { prop: "closeDelay", type: "number", default: "300", desc: "Milliseconds before the card closes" },
        { prop: "asChild", type: "boolean", default: "false", desc: "Use a custom trigger element" },
        { prop: "side", type: '"top" | "right" | "bottom" | "left"', default: '"bottom"', desc: "Preferred side of the trigger" },
        { prop: "align", type: '"start" | "center" | "end"', default: '"center"', desc: "Alignment along the trigger" },
        { prop: "sideOffset", type: "number", default: "6", desc: "Gap between the trigger and content in pixels" },
      ]} />
    </DocPage>
  )
}
