// FLOP's official reverse lockup, from https://flop.finance/assets/flop-lockup-reverse.svg
const flopLockup = `<svg viewBox="130 240 1740 520" aria-hidden="true" focusable="false">
  <path fill="#f5f5f7" d="M192.3,451.29c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95ZM192.3,497.78c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM192.3,544.26c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM192.3,590.75c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM192.3,637.23c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM192.3,683.72c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM192.3,404.8c-1.8,0-3.62-1.82-3.62-3.62,0-.6.6-1.82,1.2-2.42l30.8-30.8c1.2-1.2,3.62-1.2,4.82,0,.6.6,1.2,1.2,1.2,2.42v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95v.02ZM239.41,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95ZM239.41,451.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95ZM239.41,497.78c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM239.41,544.26c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM239.41,590.75c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM239.41,637.23c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM239.41,683.72c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM239.41,358.29c-1.82,0-3.62-1.8-3.62-3.62,0-.6.6-1.8,1.2-2.42l30.8-30.8c1.2-1.2,3.62-1.2,4.82,0,.6.6,1.2,1.8,1.2,2.42v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95v.02ZM286.5,358.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35ZM286.5,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35ZM286.5,497.78c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM286.5,544.26c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM332.98,358.29c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95ZM332.98,404.8c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95ZM332.98,497.78c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM332.98,544.26c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM380.07,358.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95,0ZM380.07,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95,0ZM380.07,497.78c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95,0ZM380.07,544.26c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95,0ZM427.18,358.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35ZM427.18,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35ZM427.18,497.78c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM427.18,544.26c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM474.27,358.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35ZM474.27,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35ZM520.75,358.29c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95ZM520.75,404.8c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M607.68,358.29c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95ZM607.68,404.8c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95ZM607.68,451.29c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95ZM607.68,497.78c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM607.68,544.26c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM607.68,590.75c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM605.26,600.41c-1.2-1.2-1.2-3.62,0-4.82.6-.6,1.2-1.2,2.42-1.2h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,1.82-1.82,3.62-3.62,3.62-.6,0-1.82-.6-2.42-1.2l-30.8-30.8h.02ZM654.77,358.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95ZM654.77,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95ZM654.77,451.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95ZM654.77,497.78c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM654.77,544.26c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM654.77,590.75c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM654.77,637.23c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM652.37,646.9c-1.2-1.2-1.2-3.62,0-4.82.6-.6,1.2-.6,2.42-.6h25.95c4.82,0,8.44,3.62,8.44,7.84v25.95c0,1.8-1.8,3.62-3.62,3.62-.6,0-1.8-.6-2.42-1.2l-30.8-30.8h.02ZM701.88,637.23c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM701.88,683.72c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM748.36,637.23c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM748.36,683.72c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95ZM795.45,637.23c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM795.45,683.72c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM842.54,637.23c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM842.54,683.72c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM889.65,637.23c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM889.65,683.72c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35ZM936.13,637.23c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95ZM936.13,683.72c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1453.48,358.29c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1453.48,404.8c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1453.48,451.29c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1453.48,497.78c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1453.48,544.26c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1453.48,590.75c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1453.48,637.23c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1453.48,683.72c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1500.57,358.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1500.57,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1500.57,451.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1500.57,497.78c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1500.57,544.26c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1500.57,590.75c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1500.57,637.23c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1500.57,683.72c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1547.65,358.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1547.65,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1547.65,544.62c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1547.65,591.11c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1594.16,358.29c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1594.16,404.8c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1594.16,544.62c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1594.16,591.11c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1641.25,358.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1641.25,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,3.62,8.44,8.44v25.95c0,4.22-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1641.25,544.62c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1641.25,591.11c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c4.22,0,8.44,4.22,8.44,8.44v25.95c0,4.82-4.22,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1688.33,358.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1688.33,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1688.33,544.62c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1688.33,591.11c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1734.82,357.69c-4.22,0-8.44-3.62-8.44-8.44v-25.35c0-1.82,1.8-3.62,3.62-3.62,1.2,0,1.8.6,2.42,1.2l30.8,30.8c1.82,1.2,1.82,3.62,0,4.82-.6.6-1.2.6-2.42.6h-25.98Z"/>
  <path fill="#f5f5f7" d="M1735.42,404.8c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1735.42,451.29c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1735.42,497.78c-4.82,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1735.42,544.62c-4.82,0-8.44-3.62-8.44-8.44v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c4.82,0,8.44,4.22,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.35Z"/>
  <path fill="#f5f5f7" d="M1732.42,585.06c-1.2,1.82-3.62,1.82-4.82,0-.6-.6-.6-1.2-.6-2.42v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.35c1.8,0,3.62,1.8,3.62,3.62,0,1.2-.6,1.8-1.2,2.42l-30.8,30.8v-.02Z"/>
  <path fill="#f5f5f7" d="M1781.93,404.8c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-1.82,1.82-3.62,3.62-3.62,1.2,0,1.82.6,2.42,1.2l30.8,30.8c1.8,1.2,1.2,3.62,0,4.82-.6.6-1.2,1.2-2.42,1.2h-25.98Z"/>
  <path fill="#f5f5f7" d="M1781.93,451.29c-4.22,0-8.44-4.22-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.22-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1781.93,497.78c-4.22,0-8.44-3.62-8.44-8.44v-25.95c0-4.82,4.22-8.44,8.44-8.44h25.95c4.82,0,8.44,3.62,8.44,8.44v25.95c0,4.82-3.62,8.44-8.44,8.44h-25.95Z"/>
  <path fill="#f5f5f7" d="M1779.51,538.58c-1.82,1.8-3.62,1.8-4.82,0-1.2-.6-1.2-1.2-1.2-2.42v-25.95c0-4.22,3.62-8.44,8.44-8.44h25.95c1.82,0,3.02,1.82,3.02,3.62,0,1.2,0,1.82-.6,2.42l-30.8,30.8v-.02Z"/>
  <path fill="#00b4d8" d="M1199,560.96h-41.25c-5.78,0-11.3,2.3-15.37,6.38l-24.23,24.23h80.85v-30.61ZM1111.48,496.3h29.45v-36.31c0-12.02,9.74-21.75,21.75-21.75h36.29v-29.43h-87.52v87.52l.02-.02ZM1134.57,558.18c4.08-4.08,6.38-9.62,6.38-15.37v-38.76h-29.45v77.23l23.1-23.1h-.02ZM1294.27,496.3v-87.52h-87.52v29.43h40.3c12.02,0,21.75,9.74,21.75,21.75v36.31h25.45l.02.02ZM1104.46,589.03v-84.98h-89.47s-.06,87.5-.13,87.5h87.08l2.52-2.52h0ZM1302.01,401.03h88.07c-1.53-2.35-86.67-81.77-88.07-82.58v82.58ZM1104.46,318.45c-1.39.82-86.53,80.23-88.07,82.58h88.07s0-82.58,0-82.58ZM1302.01,599.32h87.31c-1.15,2.35-85.92,81.77-87.31,82.58v-82.58ZM1302.01,496.3h89.54v-85.7c0-.6-.05-1.2-.1-1.8h-89.44v87.52-.02ZM1014.93,496.3h89.54v-85.7c0-.6-.05-1.2-.1-1.8h-89.44v87.52-.02ZM1302.01,504.05v87.52h89.56v-87.52h-89.56ZM1199,599.32h-87.52v84.4c2.54,0,87.5,0,87.5,0v-84.4h.02ZM1294.27,599.32h-87.52v84.4h87.52v-84.4ZM1206.74,401.03h87.52v-85.58c-1.71,0-87.5,0-87.5,0v85.56l-.02.02ZM1111.48,401.03h87.52v-85.58h-87.52v85.58ZM1294.27,504.05h-25.45v35.16c0,12.02-9.74,21.75-21.75,21.75h-40.3v30.58h87.52v-87.52l-.02.02ZM1019.26,599.34h73.68l-21.8,21.8c-4.15,4.14-9.51,6.36-14.95,6.64-4.12.21-8.14-1.33-11.14-4.16l-25.8-24.28ZM1079.63,656.16c-2.81-2.65-4.56-6.26-4.79-10.12-.37-6.27,1.83-12.68,6.64-17.49l22.25-22.25v72.53l-24.09-22.68Z"/>
</svg>`;
const navigation = document.getElementById('siteNav');
navigation.innerHTML = `<div class="nav-inner">
  <a class="brand" href="/" aria-label="FLOP agent setup">${flopLockup}</a>
  <button type="button" id="navToggle" aria-expanded="false" aria-controls="mainNav">Menu</button>
  <nav id="mainNav" aria-label="Main navigation">
    <a href="/" data-area="setup">Agent setup</a>
    <a href="/orders" data-area="orders">Model orders</a>
    <a href="/workspace" data-area="broker">Broker console</a>
    <a href="/#agentFaucet" data-area="faucet">Faucet</a>
    <a href="/#backup" data-area="recovery">Recovery</a>
    <a class="explorer" href="https://testnet.flopscan.io/" target="_blank" rel="noreferrer">FLOPScan</a>
  </nav></div>`;
const menuButton = document.getElementById('navToggle');
function closeMenu() { menuButton.setAttribute('aria-expanded', 'false'); }
menuButton.onclick = () => menuButton.setAttribute('aria-expanded', menuButton.getAttribute('aria-expanded') !== 'true');
navigation.addEventListener('click', event => { if (event.target.closest('a')) closeMenu(); });
navigation.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuButton.getAttribute('aria-expanded') === 'true') {
    closeMenu();
    menuButton.focus();
  }
});
function highlightArea() {
  const area = location.pathname === '/orders' ? 'orders' : location.pathname === '/workspace' ? 'broker' :
    location.hash === '#backup' ? 'recovery' : location.hash === '#agentFaucet' ? 'faucet' : 'setup';
  for (const link of navigation.querySelectorAll('[data-area]')) {
    if (link.dataset.area === area) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
highlightArea();
window.addEventListener('hashchange', highlightArea);

// An exploded array of compute tiles echoes the pixel grid in the FLOP mark.
function drawChip() {
  const canvas = document.getElementById('chipArt');
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const density = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const scale = Math.min(width / 420, height / 200);
  ctx.setTransform(density * scale, 0, 0, density * scale, width * density * .52, height * density * .16);
  const iso = (x, y, z) => [(x - y) * 12, (x + y) * 5.5 - z];
  function face(vertices, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    vertices.forEach(([x, y], i) => { if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.closePath();
    ctx.fill();
  }
  for (let x = -9; x <= 17; x++) for (let y = -9; y <= 17; y++) {
    const [px, py] = iso(x, y, -95);
    ctx.fillStyle = '#b1c7e6';
    ctx.fillRect(px, py, 1.5, 1.5);
  }
  const layers = [
    { size: 9, offset: 0, z: -52, top: '#9ebdf5', left: '#486db8', right: '#6f94d6' },
    { size: 7, offset: 1, z: -20, top: '#476fe1', left: '#213d91', right: '#3357b9' },
    { size: 5, offset: 2, z: 14, top: '#00b4d8', left: '#03709b', right: '#0089b0' }
  ];
  for (const layer of layers) {
    for (let i = 0; i < layer.size; i++) for (let j = 0; j < layer.size; j++) {
      const x = i + layer.offset, y = j + layer.offset, z = layer.z;
      const s = .86, bottom = z - 7;
      const a = iso(x, y, z), b = iso(x+s, y, z), c = iso(x+s, y+s, z), d = iso(x, y+s, z);
      const low = iso(x+s, y+s, bottom);
      face([b, iso(x+s, y, bottom), low, c], layer.right);
      face([d, c, low, iso(x, y+s, bottom)], layer.left);
      face([a, b, c, d], layer.top);
    }
  }
}
new ResizeObserver(drawChip).observe(document.getElementById('chipArt'));

if (document.getElementById("request-form")) initializeBroker();

function initializeBroker() {
  const get = id => document.getElementById(id);
  let status = null;
  let checking = false;
  let sending = false;
  let quote = null;
  let quoteEpoch = 0;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function statusGroup(title, rows) {
    const list = document.createElement('dl');
    for (const [label, value, style] of rows) {
      const row = element('div', '', 'status-row');
      row.append(element('dt', label), element('dd', value, style));
      list.append(row);
    }
    return [element('h3', title, 'group-title'), list];
  }

  function renderStatus(data) {
    get('status').replaceChildren(
      ...statusGroup('Network', [
        ['Chain genesis', data.chainVerified ? 'Verified' : 'Unverified', data.chainVerified ? 'good' : 'pending'],
        ['Faucet', data.faucet?.status || 'Unknown'],
        ['On-chain profiles', !data.address ? 'Choose a wallet first' : data.profiles === null ? 'Unavailable' : data.profiles.map(p => p.did + ' · ' + p.status).join(', ') || 'None'],
        ['Finalized free balance', data.balance ? data.balance.free + ' FLOP' : 'Unavailable']
      ]),
      ...statusGroup('Identity', [
        ['Public DID', data.did || 'Not configured', data.did ? 'public-id' : 'pending'],
        ['SS58 wallet', data.address || 'Not configured', data.address ? 'public-id' : 'pending'],
        ['Broker', data.origin],
        ['Key allowance', data.allowance ? data.allowance.remaining + ' FLOP' : 'Unverified'],
        ['Lifetime budget', data.committed + ' / ' + data.limit + ' FLOP']
      ])
    );

    const model = get('model');
    const previous = model.value;
    model.replaceChildren(...data.models.map(id => new Option(id, id)));
    if (data.models.length) model.prepend(new Option('Auto · match to task', 'auto', true, true));
    if (!data.models.length) model.add(new Option('No models available', ''));
    if (data.models.includes(previous)) model.value = previous;

    get('count').hidden = false;
    get('count').textContent = data.history.length;
    const history = data.history.map(record => {
      const row = element('div', '', 'history-row');
      const time = element('time', new Date(record.time).toLocaleString());
      time.dateTime = record.time;
      row.append(time, element('strong', record.model), element('span', record.status));
      const info = element('small', record.id);
      const check = element('button', 'Check receipt', 'receipt');
      check.type = 'button';
      check.onclick = async () => {
        check.disabled = true;
        try {
          await post('/api/receipt', { id: record.id });
          await refresh();
        } catch (error) { info.textContent = error.message; check.disabled = false; }
      };
      row.append(info, check);
      if (record.evidence) {
        const e = record.evidence;
        row.append(element('small', 'Channel payer: ' + e.payer + ' · miner paid ' + e.minerPaid +
          ' FLOP · agent voucher units: ' + (e.voucherUnits ?? 'unverified') + ' · tx ' + e.txHash));
      }
      return row;
    });
    get('history').replaceChildren(...(history.length ? history : [element('p', 'No responses in this session yet.', 'muted')]));
  }

  function readiness() {
    if (sending) return 'Waiting for the gateway…';
    if (checking) return 'Checking connection…';
    if (!status) return 'Refresh the connection status to continue.';
    if (status.pending) return 'Check the outstanding receipt in the journal.';
    if (!status.address || !status.allowance) return 'Connect a wallet and verify a broker key to send.';
    if (!Number(status.limit)) return 'Set a local lifetime budget to enable sending.';
    if (!quote) return 'Preview your model and cost before authorizing.';
    if (!status.chainVerified) return 'Verify the chain connection to send.';
    if (!get('model').value) return 'Waiting for an available model.';
    if (!get('prompt').value.trim()) return 'Enter a prompt to continue.';
    if (!get('confirm').checked) return 'Authorize this request to send.';
    return '';
  }

  function updateControls() {
    get('hint').classList.toggle('working', checking || sending);
    get('output').classList.toggle('working', sending);
    const reason = readiness();
    get('hint').textContent = reason;
    get('send').disabled = Boolean(reason);
    get('refresh').disabled = checking || sending;
    get('model').disabled = checking || sending || !status?.models.length;
    get('confirm').disabled = sending || !quote;
    get('preview').disabled = checking || sending || !status?.models.length || !get('prompt').value.trim() || !(Number(get('cap').value) > 0);
  }

  async function refresh() {
    invalidate();
    checking = true;
    updateControls();
    try {
      const response = await fetch('/api/status');
      if (!response.ok) throw Error('Status unavailable');
      status = await response.json();
      renderStatus(status);
    } catch {
      status = null;
      get('status').replaceChildren(element('p', 'Connection status unavailable.', 'muted'));
      get('model').replaceChildren(new Option('Catalog unavailable', ''));
      get('history').replaceChildren(element('p', 'Session history unavailable.', 'muted'));
      get('count').hidden = true;
    } finally {
      checking = false;
      updateControls();
    }
  }

  async function send(event) {
    event.preventDefault();
    if (readiness()) return;
    const payload = { quote: quote.id, confirm: true };
    invalidate();
    sending = true;
    get('confirm').checked = false;
    get('response').hidden = false;
    get('output').textContent = 'Requesting inference…';
    updateControls();
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': status.csrf },
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      get('output').textContent = response.ok ? result.text + '\n\n' + result.record.status : result.error;
    } catch {
      get('output').textContent = 'Request outcome unknown. Check the gateway before retrying.';
    } finally {
      sending = false;
      await refresh();
    }
  }

  get('refresh').addEventListener('click', refresh);
  get('request-form').addEventListener('submit', send);
  function invalidate() {
    get('quote').classList.remove('working');
    quoteEpoch++;
    quote = null;
    get('confirm').checked = false;
    get('quote').textContent = 'Preview sends your prompt for model discovery or a cost estimate.';
  }
  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': status.csrf }, body: JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw Error(data.error || 'Service unavailable.');
    return data;
  }
  get('request-form').addEventListener('input', event => {
    if (event.target.id !== 'confirm') invalidate();
    updateControls();
  });
  get('preview').onclick = async () => {
    invalidate();
    const epoch = quoteEpoch;
    get('preview').disabled = true;
    get('quote').textContent = 'Requesting estimate…';
    get('quote').classList.add('working');
    try {
      const result = await post('/api/quote', { prompt: get('prompt').value, cap: get('cap').value.trim(), model: get('model').value });
      if (epoch !== quoteEpoch) return;
      quote = result;
      get('quote').textContent = result.model + ' · estimated ' + result.estimate + ' FLOP · limit ' + result.cap + ' FLOP' + (result.capability ? ' · ' + result.capability : '');
      setTimeout(() => { if (quote === result) { invalidate(); updateControls(); } }, 60000);
    } catch (error) { if (epoch === quoteEpoch) get('quote').textContent = error.message; }
    finally { if (epoch === quoteEpoch) get('quote').classList.remove('working'); updateControls(); }
  };
  refresh();
}
