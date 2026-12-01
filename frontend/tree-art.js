export function treeArtwork() {
  return `<svg class="growth-art" viewBox="0 0 260 380" fill="none">
    <defs>
      <linearGradient id="niksenLeafSage" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#d7e3c6"/><stop offset="1" stop-color="#9eb885"/></linearGradient>
      <linearGradient id="niksenLeafFresh" x1="1" y1="0" x2="0" y2="1"><stop stop-color="#b7ce9e"/><stop offset="1" stop-color="#7e9f69"/></linearGradient>
      <linearGradient id="niksenLeafLight" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#e1e9d3"/><stop offset="1" stop-color="#b6cb9d"/></linearGradient>
      <linearGradient id="niksenBark" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#73886a"/><stop offset=".5" stop-color="#8d9f7b"/><stop offset="1" stop-color="#617b56"/></linearGradient>
    </defs>
    <g class="growth-halo">
      <path d="M31 241C12 188 31 104 80 67c44-34 103-22 133 19 34 45 31 129 2 181-25 44-87 58-133 36-22-10-41-32-51-62Z" fill="#e1e8d5"/>
      <ellipse cx="130" cy="182" rx="101" ry="130" stroke="#c4d1b7" stroke-width=".8" stroke-dasharray="1 7"/>
    </g>
    <ellipse cx="130" cy="350" rx="72" ry="9" fill="#c9d4b9" opacity=".35"/>
    <ellipse cx="130" cy="349" rx="40" ry="4" fill="#a9bb95" opacity=".2"/>
    <g stroke-linecap="round" stroke-linejoin="round">
      <g class="growing-stem">
        <path d="M124 347c3-26 1-49 3-74 2-39 7-76 12-110 4-30 11-61 18-88-4 31-10 61-13 90-5 40-8 76-9 111-1 26 0 48 3 71-5-2-9-2-14 0Z" fill="url(#niksenBark)"/>
        <path d="M130 333c-2-48 5-110 10-147m4-25 10-63" stroke="#b0bda0" stroke-width=".8" opacity=".75"/>
        <path d="M131 281c-16-13-30-31-44-46" stroke="#728962" stroke-width="2.6"/>
        <path d="M134 242c18-14 35-29 50-46" stroke="#6d865d" stroke-width="2.3"/>
        <path d="M140 201c-14-12-29-30-43-49" stroke="#7c926c" stroke-width="2"/>
        <path d="M149 155c13-9 26-25 36-42" stroke="#7c926c" stroke-width="1.8"/>
        <path d="M132 301c11-4 20-12 27-22m-20-106c-8-8-14-18-18-28" stroke="#8a9d78" stroke-width="1.4"/>
      </g>
      <g class="growing-leaf leaf-a">
        <path d="M131 280C113 287 83 271 70 250c-6-9-8-18-10-28 15 0 29 5 41 13 16 11 24 26 30 45Z" fill="url(#niksenLeafSage)" stroke="#7c9369" stroke-width="1.1"/>
        <path d="M126 276c-19-14-40-31-58-47m23 20-4-13m16 24-17-2m28 10-4-14" stroke="#89a174" stroke-width=".85"/>
        <path d="M127 295c-20 5-39-2-47-19 21-3 38 4 47 19Z" fill="url(#niksenLeafLight)" stroke="#94a780" stroke-width=".9"/>
        <path d="m123 293-35-14" stroke="#9bad88" stroke-width=".7"/>
      </g>
      <g class="growing-leaf leaf-b">
        <path d="M134 242c1-21 15-42 33-51 12-6 25-9 38-8-2 14-7 27-17 38-14 16-33 23-54 21Z" fill="url(#niksenLeafFresh)" stroke="#6c8759" stroke-width="1.1"/>
        <path d="M139 238c19-13 41-32 60-49m-40 35 3-17m10 8 16-2m-7-10 2-10" stroke="#77975f" stroke-width=".9"/>
        <path d="M157 281c0-21 11-34 28-37 1 19-11 33-28 37Z" fill="url(#niksenLeafSage)" stroke="#8ba275" stroke-width=".9"/>
        <path d="m159 276 22-27" stroke="#90a87a" stroke-width=".7"/>
      </g>
      <g class="growing-leaf leaf-c">
        <path d="M140 200c-18 0-38-11-49-27-8-11-11-25-11-38 17 3 32 10 44 22 11 11 15 26 16 43Z" fill="url(#niksenLeafLight)" stroke="#879b74" stroke-width="1.1"/>
        <path d="M136 195c-15-17-33-34-49-52m20 22-1-13m13 27-17-4m27 14-1-13" stroke="#9bae86" stroke-width=".85"/>
        <path d="M125 157c-19-7-27-23-24-41 17 8 26 22 24 41Z" fill="url(#niksenLeafSage)" stroke="#8da57a" stroke-width=".9"/>
        <path d="m123 152-18-29" stroke="#94ab80" stroke-width=".7"/>
      </g>
      <g class="growing-leaf leaf-d">
        <path d="M149 155c1-16 9-31 21-40 12-10 27-13 42-12-3 16-11 30-24 39-11 9-25 13-39 13Z" fill="url(#niksenLeafSage)" stroke="#7e9669" stroke-width="1.1"/>
        <path d="M153 152c18-13 35-27 52-43m-31 27 2-13m8 5 13-2" stroke="#8da579" stroke-width=".85"/>
        <path d="M172 125c-2-18 7-32 23-39 4 17-6 33-23 39Z" fill="url(#niksenLeafLight)" stroke="#97ad83" stroke-width=".9"/>
        <path d="m175 120 16-28" stroke="#9fb28d" stroke-width=".7"/>
      </g>
      <g class="growing-leaf leaf-e">
        <path d="M156 105c-12-12-17-27-13-43 3-13 10-24 21-33 9 13 13 28 10 42-2 14-9 26-18 34Z" fill="url(#niksenLeafLight)" stroke="#7e956b" stroke-width="1.1"/>
        <path d="M157 100c1-20 3-41 6-63m-5 31-8-10m8 24 10-10" stroke="#9aac86" stroke-width=".85"/>
      </g>
      <g stroke="#92a580" stroke-width="1" opacity=".8">
        <path d="M129 343c-5 9-14 8-23 12m27-12c4 6 10 9 20 10m-26-5-3 9m14-7 5 6"/>
        <path d="M75 345c0-6-2-10-5-13m6 13c2-8 5-12 9-14m101 15c0-5 1-9 4-13m-5 12-5-7"/>
      </g>
      <path d="M101 349c17-2 39-2 57 0" stroke="#b3c1a1" stroke-width="1.2"/>
    </g>
  </svg>`;
}
