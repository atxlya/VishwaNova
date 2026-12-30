import {
  type Edge, Handle, MarkerType, type Node, type NodeProps, Position, ReactFlow, ReactFlowProvider, useReactFlow,
} from '@xyflow/react'
import { useEffect, useMemo, useRef } from 'react'
import type { Analysis, GraphNode, Path } from './api'
import { LabelChip } from './parts'

const COLUMNS: { id: GraphNode['column']; title: string }[] = [
  { id: 'source', title: 'Content comes in' },
  { id: 'private', title: 'Private data' },
  { id: 'exit', title: 'Goes out or is lost' },
]
const WIDTH = 284
const HEIGHT = 116
const GAP = 130
const TALL = 452
const FIT = { padding: { x: '24px', y: '4px' }, maxZoom: 3 } as const

type ToolNode = Node<{ node: GraphNode; order: number[]; faded: boolean }, 'tool'>
type HeadingNode = Node<{ title: string }, 'heading'>

function ToolBox({ data }: NodeProps<ToolNode>) {
  const { node, order, faded } = data
  return (
    <div className={`node${order.length ? ' node-attack' : ''}${faded ? ' node-faded' : ''}`}>
      {[Position.Left, Position.Right].map((side) => (
        <span key={side}>
          <Handle type="target" id={`${side}-in`} position={side} isConnectable={false} />
          <Handle type="source" id={`${side}-out`} position={side} isConnectable={false} />
        </span>
      ))}
      {order.length > 0 && <span className="node-order">{order.join(', ')}</span>}
      <span className="tool">{node.tool}</span>
      <span className="node-labels">{node.labels.map((l) => <LabelChip key={l} label={l} />)}</span>
    </div>
  )
}

const Heading = ({ data }: NodeProps<HeadingNode>) => <div className="node-heading">{data.title}</div>
const nodeTypes = { tool: ToolBox, heading: Heading }

/** Private tools sit at the top and bottom, so lines from the first column to the last pass between them. */
function middleOf(column: GraphNode['column'], index: number, count: number, tall: number): number {
  if (column !== 'private') return (tall * (index + 0.5)) / count
  return count === 1 ? 0 : (tall * index) / (count - 1)
}

function build(analysis: Analysis, selected: Path | undefined) {
  const columnOf = Object.fromEntries(
    analysis.nodes.map((n) => [n.id, COLUMNS.findIndex((c) => c.id === n.column)]),
  )
  // More tools than fit make the picture taller, so that boxes never overlap.
  const most = Math.max(...COLUMNS.map((c) => analysis.nodes.filter((n) => n.column === c.id).length))
  const tall = Math.max(TALL, most * (HEIGHT + 30))
  const nodes: (ToolNode | HeadingNode)[] = COLUMNS.flatMap((column, x) => {
    const inColumn = analysis.nodes.filter((n) => n.column === column.id)
    const left = x * (WIDTH + GAP)
    return [
      {
        id: `heading-${column.id}`, type: 'heading' as const, data: { title: column.title },
        position: { x: left, y: -HEIGHT / 2 - 60 }, width: WIDTH, height: 40,
      },
      ...inColumn.map((node, i) => {
        const order = selected?.nodes.flatMap((id, step) => (id === node.id ? [step + 1] : [])) ?? []
        return {
          id: node.id, type: 'tool' as const,
          data: { node, order, faded: !!selected && !order.length },
          position: { x: left, y: middleOf(column.id, i, inColumn.length, tall) - HEIGHT / 2 },
          width: WIDTH, height: HEIGHT,
        }
      }),
    ]
  })

  const line = (source: string, target: string, attack: boolean): Edge => {
    const forward = columnOf[source] <= columnOf[target]
    return {
      id: `${attack ? 'attack' : 'flow'} ${source} ${target}`, source, target,
      sourceHandle: `${forward ? 'right' : 'left'}-out`, targetHandle: `${forward ? 'left' : 'right'}-in`,
      zIndex: attack ? 10 : 0,
      style: attack ? { stroke: '#ff5a68', strokeWidth: 6 } : { stroke: '#3d7f92', strokeWidth: 2 },
      markerEnd: attack
        ? { type: MarkerType.ArrowClosed, color: '#ff5a68', width: 50, height: 50, markerUnits: 'userSpaceOnUse' }
        : undefined,
    }
  }
  const attack = selected ? selected.nodes.slice(1).map((id, i) => line(selected.nodes[i], id, true)) : []
  return { nodes, edges: [...analysis.edges.map((e) => line(e.source, e.target, false)), ...attack] }
}

function Flow({ analysis, selected }: { analysis: Analysis; selected: Path | undefined }) {
  const { nodes, edges } = useMemo(() => build(analysis, selected), [analysis, selected])
  const { fitView } = useReactFlow()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const observer = new ResizeObserver(() => void fitView(FIT))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [fitView])

  return (
    <div className="graph" ref={box}>
      <ReactFlow
        nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={FIT} maxZoom={3} minZoom={0.1}
        nodesDraggable={false} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false}
        elementsSelectable={false} panOnDrag={false} zoomOnScroll={false} zoomOnPinch={false}
        zoomOnDoubleClick={false} preventScrolling={false}
      />
    </div>
  )
}

export const Graph = (props: { analysis: Analysis; selected: Path | undefined }) => (
  <ReactFlowProvider>
    <Flow {...props} />
  </ReactFlowProvider>
)
