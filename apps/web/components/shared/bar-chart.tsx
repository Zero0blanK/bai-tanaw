'use client';

import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardHeader } from '@/components/ui/card';
import { Empty } from '@/components/ui/feedback';

export interface BarDatum {
  label: string;
  value: number;
  /** Mark color; defaults to the single-series brand color. Text never uses it. */
  color?: string;
  /** Optional destination URL when the user clicks this bar or table row. */
  href?: string;
}

const BRAND = '#000000';
const BAR_PX = 14;

/**
 * Horizontal single-series bar chart (dataviz rules: one baseline, <=24px bars, rounded-none data-end,
 * value at the tip in text ink, recessive grid, hover tooltip, clickable drill-down, and a table view).
 */
export function HBarChart({
  title,
  description,
  data,
  emptyText = 'Nothing to show yet',
  actions,
}: {
  title: string;
  description?: string;
  data: BarDatum[];
  emptyText?: string;
  actions?: ReactNode;
}) {
  const router = useRouter();
  const [hovered, setHovered] = useState<number | null>(null);
  const total = data.reduce((a, d) => a + d.value, 0);
  const hasLinks = data.some((d) => Boolean(d.href));
  const height = Math.max(96, data.length * (BAR_PX + 10) + 26);

  function handleBarClick(_entry: unknown, index: number) {
    const target = data[index]?.href;
    if (target) router.push(target);
  }

  return (
    <Card>
      <CardHeader title={title} {...(description ? { description } : {})} {...(actions ? { actions } : {})} />
      {total === 0 ? (
        <Empty title={emptyText} />
      ) : (
        <div className="px-2 pb-1 pt-1">
          <div style={{ height }} role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${d.value}`).join(', ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data}
                layout="vertical"
                margin={{ top: 4, right: 36, bottom: 4, left: 8 }}
                barCategoryGap={2}
                onMouseLeave={() => setHovered(null)}
              >
                <CartesianGrid horizontal={false} stroke="#e0e0dc" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#63635f' }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="label" width={112} tick={{ fontSize: 12, fill: '#000000', fontWeight: 600 }} axisLine={{ stroke: '#000000' }} tickLine={false} />
                <Tooltip
                  cursor={{ fill: '#efefec' }}
                  formatter={(value, _name, item) => {
                    const datum = item?.payload as BarDatum | undefined;
                    return [String(value), datum?.href ? 'Count (click to open)' : 'Count'];
                  }}
                  contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#000000' }}
                />
                <Bar
                  dataKey="value"
                  barSize={BAR_PX}
                  radius={0}
                  isAnimationActive={false}
                  onClick={handleBarClick}
                  onMouseEnter={(_entry, idx) => setHovered(idx)}
                >
                  {data.map((d, idx) => (
                    <Cell
                      key={d.label}
                      fill={d.color ?? BRAND}
                      fillOpacity={hovered !== null && hovered !== idx ? 0.55 : 1}
                      style={d.href ? { cursor: 'pointer' } : undefined}
                    />
                  ))}
                  <LabelList dataKey="value" position="right" style={{ fontSize: 12, fill: '#000000', fontWeight: 700 }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="flex items-center justify-between px-2 pb-2 text-xs text-ink-600">
            <details className="w-full">
              <summary className="flex cursor-pointer select-none items-center justify-between">
                <span>Show as table</span>
                {hasLinks && <span className="text-[11px] text-ink-400">Click any bar to filter</span>}
              </summary>
              <table className="mt-2 w-full">
                <tbody>
                  {data.map((d) => (
                    <tr key={d.label} className="border-t border-ink-100">
                      <td className="py-1">
                        {d.href ? (
                          <Link href={d.href} className="inline-flex items-center gap-1 font-medium text-black underline-offset-4 hover:underline">
                            {d.label}
                            <ArrowRight className="h-3 w-3 text-ink-400" aria-hidden />
                          </Link>
                        ) : (
                          d.label
                        )}
                      </td>
                      <td className="py-1 text-right font-medium tabular-nums">{d.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>
        </div>
      )}
    </Card>
  );
}
