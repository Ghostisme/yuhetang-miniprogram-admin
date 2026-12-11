import type {ReactNode} from 'react'
import {ConfigProvider} from 'antd'

const instantControls={token:{motion:false}}

/** Management controls must not wait for OS/browser animation completion.
 * Keep the provider topology stable when accessibility preferences change, too.
 * Decorative brand content is unaffected; only Ant Design transitions are off.
 */
export default function AdminMotionProvider({children}:{children:ReactNode}){
  return <ConfigProvider theme={instantControls}>{children}</ConfigProvider>
}
