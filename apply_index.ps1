param()
$f = "c:\Users\Admin\Desktop\Curso de IA\Labs\WebComprasKiro\frontend\index.html"
$c = Get-Content $f -Raw -Encoding UTF8

# B. Featured grid with WA button
$oldFeat = "grid.innerHTML = dest.map(p => {`n        const cat = C.categorias[p.categoria] || { label: p.categoria };`n        return ``"
$newFeat = "grid.innerHTML = dest.map(p => {`n        const cat = C.categorias[p.categoria] || { label: p.categoria };`n        const waMsg = encodeURIComponent('Hola, quisiera consultar sobre: ' + p.nombre);`n        const waUrl = 'https://wa.me/' + C.contacto.whatsapp + '?text=' + waMsg;`n        return ``"
$c = $c.Replace($oldFeat, $newFeat)

$oldOverlay = "<div><small>`${cat.label}</small><h6>`${p.nombre}</h6></div>"
$newOverlay = "<div>`n                  <small>`${cat.label}</small>`n                  <h6>`${p.nombre}</h6>`n                  <a href=`"`${waUrl}`" target=`"_blank`" rel=`"noopener`" class=`"btn btn-sm mt-1`" style=`"background:var(--accent);color:#fff;font-size:.72rem;padding:.25rem .7rem;border-radius:50px;display:inline-block;`" aria-label=`"Consultar precio de `${p.nombre} por WhatsApp`"><i class=`"bi bi-whatsapp me-1`"></i>Consultar precio</a>`n                </div>"
$c = $c.Replace($oldOverlay, $newOverlay)
Write-Host "feat WA: $($c -match 'Consultar precio')"

# B. Cat grid WA link
$oldTagPill = "<span class=`"tag-pill`" style=`"background:`${c.bg};color:`${c.color};`">`${count} art`"
$idx = $c.IndexOf('<span class="tag-pill" style="background:${c.bg};color:${c.color};">${count}')
Write-Host "tag-pill idx: $idx"

Set-Content $f -Value $c -Encoding UTF8 -NoNewline
Write-Host "SAVED step1"