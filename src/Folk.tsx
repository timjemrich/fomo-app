// The pegs from the map, up close.
export const Folk = ({ n }: { n: number }) => <span className="folk" aria-hidden="true">{Array.from({ length: n }, (_, i) => <img key={i} src={`/pegs/${2 + i % 3}.png`} alt="" style={{ animationDelay: `${i * 130}ms` }} />)}</span>;
