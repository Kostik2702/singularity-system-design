// Список окон на экране: владелец и заголовок. Запуск: swift windows.swift
import CoreGraphics
import Foundation

let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] ?? []
for w in list {
  let owner = w[kCGWindowOwnerName as String] as? String ?? ""
  let name = w[kCGWindowName as String] as? String ?? ""
  let layer = w[kCGWindowLayer as String] as? Int ?? 0
  let pid = w[kCGWindowOwnerPID as String] as? Int ?? 0
  if layer >= 0 { print("pid=\(pid) layer=\(layer) owner=\(owner) title=\(name)") }
}
